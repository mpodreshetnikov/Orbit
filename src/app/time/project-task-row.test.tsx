import React from "react";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TimeTaskError, type TimeTask } from "@/hooks/use-time-tasks";
import type { TimeWorkspace } from "@/hooks/use-time-workspace";
import type { TimePlan } from "@/hooks/use-time-plans";
import messages from "@/messages/en.json";
import russian from "@/messages/ru.json";
import { ProjectTaskRow, ProjectTaskRowsProvider } from "./project-task-row";
import type { LeaveInlineTask } from "./task-inline-editor";

const hooks = vi.hoisted(() => ({
  tasks: vi.fn(),
  features: vi.fn(),
  plan: vi.fn(),
  work: vi.fn(),
  timer: vi.fn(),
  complete: vi.fn(),
  update: vi.fn(),
  reset: vi.fn(),
  resetFeatures: vi.fn(),
  taskMutation: vi.fn(),
  featureMutation: vi.fn(),
  offline: vi.fn(),
}));
vi.mock("@/hooks/use-time-tasks", async (load) => ({
  ...(await load<typeof import("@/hooks/use-time-tasks")>()),
  useTimeTasks: hooks.tasks,
  useTimeTaskMutation: hooks.taskMutation,
}));
vi.mock("@/hooks/use-time-task-features", () => ({
  useTimeTaskFeatures: hooks.features,
  useTimeTaskFeatureMutation: hooks.featureMutation,
}));
vi.mock("@/hooks/use-time-plans", () => ({ useTimePlans: hooks.plan }));
vi.mock("./tracking-today", () => ({ useTrackingToday: hooks.work }));
vi.mock("./tracking-timer", () => ({ useTrackingTimer: hooks.timer }));
vi.mock("./task-dialog", () => ({ useTaskOffline: hooks.offline }));

const data = {
  workspace: { id: "family", time_zone: "UTC" },
  me: { id: "member", kind: "human", role: "member", status: "active" },
  settings: { time_zone: null },
  teams: [{ id: "team", key: "HOME", archived_at: null }],
  links: [{ member_id: "member", team_id: "team" }],
} as TimeWorkspace;
const parent = {
  id: "parent",
  title: "Gather props",
  number: 1,
  team_id: "team",
  state_id: "open",
  revision: 1,
} as TimeTask;
const child = {
  ...parent,
  id: "child",
  title: "Pack brushes",
  number: 2,
  parent_task_id: parent.id,
};
const labels = messages.time.task;
const trackingText = messages.time.tracking;
const today = "2027-01-02";
const openState = {
  id: "open",
  team_id: "team",
  name: "To do",
  type: "unstarted",
  is_type_default: true,
};
const doneState = {
  id: "done",
  team_id: "team",
  name: "Done",
  type: "completed",
  is_type_default: true,
};
const canceledState = { ...doneState, id: "canceled", name: "Canceled", type: "canceled" };
const canceledTask = { ...parent, state_id: canceledState.id };
const fixture = {
  tasks: [parent, child],
  teams: [{ id: "team", subtask_close_policy: "ask" }],
  identifiers: [],
  states: [openState, doneState, canceledState],
};

function show({
  locale = "en",
  workspace = data,
  tasks = [parent, child],
  provider = true,
  withinList = true,
  canCreateInPlacement,
  leaveGuard,
  visibleTaskIds,
  onCreated,
}: {
  locale?: "en" | "ru";
  workspace?: TimeWorkspace;
  tasks?: TimeTask[];
  provider?: boolean;
  withinList?: boolean;
  canCreateInPlacement?: (task: TimeTask) => boolean;
  leaveGuard?: React.RefObject<LeaveInlineTask | null>;
  visibleTaskIds?: Set<string>;
  onCreated?: (task: TimeTask, continuing: boolean) => void;
} = {}) {
  const onOpen = vi.fn();
  const tree = (guard = leaveGuard) => (
    <NextIntlClientProvider
      locale={locale}
      messages={locale === "ru" ? russian : messages}
      timeZone="UTC"
    >
      {provider ? (
        <ProjectTaskRowsProvider
          data={workspace}
          canCreateInPlacement={canCreateInPlacement}
          leaveGuard={guard}
          visibleTaskIds={visibleTaskIds}
          onCreated={onCreated}
        >
          {rows()}
        </ProjectTaskRowsProvider>
      ) : (
        rows()
      )}
    </NextIntlClientProvider>
  );

  function rows() {
    return (
      <div data-project-task-list={withinList ? "" : undefined}>
        {tasks
          .filter((task) => !visibleTaskIds || visibleTaskIds.has(task.id))
          .map((task) => (
            <div key={task.id} role="group" aria-label={task.id}>
              <ProjectTaskRow data={workspace} task={task} onOpen={onOpen} />
            </div>
          ))}
      </div>
    );
  }

  const { rerender, unmount } = render(tree());
  return { onOpen, unmount, refresh: (guard = leaveGuard) => rerender(tree(guard)) };
}

function row(task = parent) {
  return within(screen.getByRole("group", { name: task.id }));
}

function statusButton(label = labels.completeTask, task = parent) {
  return row(task).getByRole("button", { name: label.replace("{title}", task.title) });
}

function timerButton(label = trackingText.start, task = parent) {
  return row(task).getByRole("button", { name: `${label} · ${task.title}` });
}

function slot(id: string, patch: Partial<TimePlan> = {}): TimePlan {
  return {
    id,
    task_id: parent.id,
    plan_date: today,
    starts_at: `${today}T10:00:00Z`,
    duration_minutes: 30,
    time_zone: "UTC",
    time_mode: "timed",
    sort_order: 0,
    ...patch,
  } as TimePlan;
}

function session(taskId: string, patch = {}) {
  return {
    task_id: taskId,
    finished_at: null,
    deleted_at: null,
    parallel_group_id: "active",
    ...patch,
  };
}

function timer({
  status,
  sessions = [],
  show = true,
  pending = false,
  loading = false,
}: {
  status?: "running" | "paused";
  sessions?: ReturnType<typeof session>[];
  show?: boolean;
  pending?: boolean;
  loading?: boolean;
} = {}) {
  const run = vi.fn();
  const open = vi.fn();
  hooks.timer.mockReturnValue({
    show,
    pending,
    query: {
      data: loading
        ? undefined
        : {
            state: status ? { status, parallel_group_id: "active" } : null,
            sessions,
          },
    },
    run,
    open,
  });
  return { run, open };
}

describe("project task rows", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(`${today}T12:00:00Z`));
    hooks.tasks.mockReturnValue({ data: fixture, isError: false });
    hooks.features.mockReturnValue({ data: { relations: [] }, isError: false });
    hooks.plan.mockReturnValue({ data: [], isPending: false, isError: false });
    hooks.work.mockReturnValue({ query: { isSuccess: true, isError: false }, slices: [], now: 0 });
    hooks.timer.mockReturnValue(undefined);
    hooks.complete.mockResolvedValue("completion");
    hooks.update.mockResolvedValue(parent.id);
    hooks.taskMutation.mockReturnValue({
      reset: hooks.reset,
      mutateAsync: hooks.update,
      isPending: false,
      error: null,
    });
    hooks.featureMutation.mockReturnValue({
      reset: hooks.resetFeatures,
      mutateAsync: hooks.complete,
      isPending: false,
      error: null,
    });
    hooks.offline.mockReturnValue(false);
  });

  afterEach(() => vi.useRealTimers());

  it("uses shared queries for both rows and keeps opening and editing independent", () => {
    const { onOpen } = show();
    expect(hooks.tasks).toHaveBeenCalledOnce();
    expect(hooks.plan).toHaveBeenCalledOnce();
    expect(hooks.work).toHaveBeenCalledOnce();
    const title = screen.getByRole("button", { name: "HOME-1 Gather props" });
    expect(title).toHaveAttribute("data-project-task-title", parent.id);
    fireEvent.click(title);
    expect(onOpen).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole("button", { name: `${labels.edit} ${parent.title}` }));
    expect(row().getByRole("textbox", { name: labels.title })).toHaveValue(parent.title);
    expect(onOpen).toHaveBeenCalledOnce();
  });

  it("waits for the subtask policy choice before completing a parent", async () => {
    const { onOpen } = show();
    fireEvent.click(
      screen.getByRole("button", {
        name: `${labels.completeTask.replace("{title}", parent.title)}`,
      }),
    );
    const dialog = screen.getByRole("dialog", { name: labels.completeParent });
    expect(hooks.complete).not.toHaveBeenCalled();
    expect(onOpen).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole("button", { name: labels.onlyParent }));
    expect(await screen.findByText(labels.completionSaved)).toBeInTheDocument();
    expect(hooks.complete).toHaveBeenCalledExactlyOnceWith({
      type: "complete",
      taskId: parent.id,
      revision: 1,
      stateId: "done",
      mode: "parent",
    });
  });

  it("asks about open subtasks if the team policy is unavailable and keeps a failed choice open", () => {
    hooks.tasks.mockReturnValue({ data: { ...fixture, teams: [] } });
    const { refresh } = show();
    fireEvent.click(statusButton());
    const dialog = within(screen.getByRole("dialog", { name: labels.completeParent }));
    expect(dialog.getByText("This task has 1 open subtask.")).toBeVisible();
    hooks.featureMutation.mockReturnValue({
      ...hooks.featureMutation(),
      isPending: true,
      error: new TimeTaskError("PT409"),
    });
    refresh();
    expect(dialog.getByRole("button", { name: labels.completeAll })).toBeDisabled();
    expect(dialog.getByRole("alert")).toHaveTextContent(labels.stale);
    expect(screen.getAllByRole("alert", { hidden: true })).toHaveLength(1);
  });

  it("uses the task team's own completion policy when another team asks about subtasks", async () => {
    hooks.tasks.mockReturnValue({
      data: {
        ...fixture,
        teams: [
          { id: "other", subtask_close_policy: "ask" },
          { id: parent.team_id, subtask_close_policy: "none" },
        ],
      },
    });
    show();
    fireEvent.click(statusButton());
    expect(await screen.findByText(labels.completionSaved)).toBeVisible();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(hooks.complete).toHaveBeenCalledExactlyOnceWith({
      type: "complete",
      taskId: parent.id,
      revision: parent.revision,
      stateId: doneState.id,
      mode: undefined,
    });
  });

  it("keeps opening available in the row menu when editing is forbidden", () => {
    const { onOpen } = show({ workspace: { ...data, me: { ...data.me, role: "guest" } } });
    expect(
      row().queryByRole("button", { name: `${labels.edit} ${parent.title}` }),
    ).not.toBeInTheDocument();
    fireEvent.keyDown(
      row().getByRole("button", { name: labels.taskActions.replace("{title}", parent.title) }),
      { key: "Enter" },
    );
    expect(screen.queryByRole("menuitem", { name: labels.edit })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("menuitem", { name: labels.openTask }));
    expect(onOpen).toHaveBeenCalledOnce();
    expect(row().queryByRole("textbox", { name: labels.title })).not.toBeInTheDocument();
  });

  it("allows editing from the menu independently of the open action", () => {
    const { onOpen } = show();
    expect(row().getByRole("button", { name: `${labels.edit} ${parent.title}` })).toHaveClass(
      "hidden",
      "sm:inline-flex",
    );
    fireEvent.keyDown(
      row().getByRole("button", { name: labels.taskActions.replace("{title}", parent.title) }),
      { key: "Enter" },
    );
    fireEvent.click(screen.getByRole("menuitem", { name: labels.edit }));
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    expect(row().getByRole("textbox", { name: labels.title })).toHaveValue(parent.title);
    expect(onOpen).not.toHaveBeenCalled();
  });

  it("renames on F2 and creates a sibling with the same project, team and direction", async () => {
    const task = {
      ...parent,
      project_id: "project",
      direction_id: "direction",
      parent_task_id: null,
    };
    const created = { ...task, id: "sibling", number: 2, title: "Return rented equipment" };
    const tasks = [task];
    hooks.tasks.mockReturnValue({ data: { ...fixture, tasks } });
    hooks.update.mockResolvedValueOnce(task.id).mockImplementationOnce(async () => {
      tasks.push(created);
      return created.id;
    });
    const onCreated = vi.fn();
    const { refresh } = show({
      tasks,
      canCreateInPlacement: ({ project_id }) => project_id === "project",
      onCreated,
    });
    fireEvent.keyDown(row().getByRole("button", { name: `HOME-1 ${task.title}` }), { key: "F2" });
    const rename = row().getByRole("textbox", { name: labels.title });
    fireEvent.change(rename, { target: { value: "Gather workshop props" } });
    await act(async () => fireEvent.keyDown(rename, { key: "Enter" }));
    const sibling = row().getByRole("textbox", { name: labels.newTask });
    expect(sibling).toHaveValue("");
    fireEvent.change(sibling, { target: { value: "Return rented equipment" } });
    await act(async () => fireEvent.keyDown(sibling, { key: "Enter" }));
    refresh();
    expect(hooks.update).toHaveBeenNthCalledWith(1, {
      type: "update",
      id: task.id,
      revision: task.revision,
      patch: { title: "Gather workshop props" },
    });
    expect(hooks.update).toHaveBeenNthCalledWith(2, {
      type: "create",
      title: "Return rented equipment",
      teamId: task.team_id,
      requestId: expect.any(String),
      fields: { project_id: task.project_id, direction_id: task.direction_id },
      requireLinkedProjectTeam: true,
    });
    expect(row().queryByRole("textbox", { name: labels.newTask })).not.toBeInTheDocument();
    expect(row(created).getByRole("textbox", { name: labels.newTask })).toHaveValue("");
    expect(onCreated).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ id: created.id, title: created.title }),
      true,
    );
  });

  it("continues under the same parent on Enter and nests under the newly created ID on Shift+Enter", async () => {
    const task = {
      ...parent,
      project_id: "project",
      direction_id: "direction",
      parent_task_id: null,
    };
    hooks.tasks.mockReturnValue({
      data: { ...fixture, tasks: [task], teams: [{ ...fixture.teams[0], subtask_max_depth: 2 }] },
    });
    hooks.update
      .mockResolvedValueOnce("first-child")
      .mockResolvedValueOnce("second-child")
      .mockResolvedValueOnce("grandchild");
    show({ tasks: [task], canCreateInPlacement: () => true });
    fireEvent.keyDown(row().getByRole("button", { name: `HOME-1 ${task.title}` }), { key: "F2" });
    await act(async () =>
      fireEvent.keyDown(row().getByRole("textbox", { name: labels.title }), {
        key: "Enter",
        shiftKey: true,
      }),
    );
    async function createChild(title: string, shiftKey: boolean) {
      const input = row().getByRole("textbox", { name: labels.newSubtask });
      fireEvent.change(input, { target: { value: title } });
      await act(async () => fireEvent.keyDown(input, { key: "Enter", shiftKey }));
    }
    await createChild("First child", false);
    await createChild("Second child", true);
    await createChild("Grandchild", true);
    expect(
      hooks.update.mock.calls.map(([action]) => [
        action.title,
        action.fields,
        action.requireLinkedProjectTeam,
      ]),
    ).toEqual([
      ["First child", { parent_task_id: task.id }, true],
      ["Second child", { parent_task_id: task.id }, true],
      ["Grandchild", { parent_task_id: "second-child" }, true],
    ]);
    expect(row().queryByRole("textbox", { name: labels.newSubtask })).not.toBeInTheDocument();
  });

  it.each([true, false])(
    "keeps a changed project row until the member saves or discards it (save = %s)",
    async (save) => {
      const { onOpen } = show();
      fireEvent.keyDown(row().getByRole("button", { name: `HOME-1 ${parent.title}` }), {
        key: "F2",
      });
      const draft = row().getByRole("textbox", { name: labels.title });
      fireEvent.change(draft, { target: { value: "Keep the changed title" } });
      const otherTitle = row(child).getByRole("button", { name: `HOME-2 ${child.title}` });
      fireEvent.click(otherTitle);
      const confirmation = () => within(screen.getByRole("dialog", { name: labels.inlineUnsaved }));
      expect(onOpen).not.toHaveBeenCalled();
      fireEvent.click(confirmation().getByRole("button", { name: messages.common.cancel }));
      expect(draft).toHaveValue("Keep the changed title");
      fireEvent.click(otherTitle);
      await act(async () =>
        fireEvent.click(
          confirmation().getByRole("button", {
            name: save ? messages.common.save : labels.discardInline,
          }),
        ),
      );
      expect(onOpen).toHaveBeenCalledOnce();
      expect(hooks.update).toHaveBeenCalledTimes(save ? 1 : 0);
      expect(row().queryByRole("textbox", { name: labels.title })).not.toBeInTheDocument();
    },
  );

  it("allows renaming but does not open a creation draft in a closed or unlinked placement", async () => {
    show({ canCreateInPlacement: () => false });
    fireEvent.keyDown(row().getByRole("button", { name: `HOME-1 ${parent.title}` }), { key: "F2" });
    await act(async () =>
      fireEvent.keyDown(row().getByRole("textbox", { name: labels.title }), { key: "Enter" }),
    );
    expect(row().getByRole("button", { name: `HOME-1 ${parent.title}` })).toBeVisible();
    expect(row().queryByRole("textbox")).not.toBeInTheDocument();
    expect(hooks.update).not.toHaveBeenCalled();
    fireEvent.keyDown(row().getByRole("button", { name: `HOME-1 ${parent.title}` }), { key: "F2" });
    const draft = row().getByRole("textbox", { name: labels.title });
    fireEvent.change(draft, { target: { value: "Discard me" } });
    fireEvent.keyDown(draft, { key: "Escape" });
    expect(row().getByRole("button", { name: `HOME-1 ${parent.title}` })).toBeVisible();
    expect(hooks.update).not.toHaveBeenCalled();
  });

  it("keeps a local title draft but blocks saving after a permissions refresh fails", () => {
    const { refresh } = show();
    fireEvent.keyDown(row().getByRole("button", { name: `HOME-1 ${parent.title}` }), { key: "F2" });
    const draft = row().getByRole("textbox", { name: labels.title });
    fireEvent.change(draft, { target: { value: "A title to keep" } });
    hooks.tasks.mockReturnValue({ data: fixture, isError: true });
    refresh();
    expect(draft).toHaveValue("A title to keep");
    expect(row().getByRole("button", { name: messages.common.save })).toBeDisabled();
    fireEvent.keyDown(draft, { key: "Enter" });
    expect(hooks.update).not.toHaveBeenCalled();
  });

  it("preserves a draft outside the filtered rows and validates it against the current task", () => {
    const visibleTaskIds = new Set([parent.id, child.id]);
    const { refresh } = show({ visibleTaskIds });
    fireEvent.keyDown(row().getByRole("button", { name: `HOME-1 ${parent.title}` }), { key: "F2" });
    fireEvent.change(row().getByRole("textbox", { name: labels.title }), {
      target: { value: "A draft outside the filter" },
    });
    expect(screen.getAllByRole("textbox", { name: labels.title })).toHaveLength(1);
    visibleTaskIds.delete(parent.id);
    refresh();
    expect(screen.queryByRole("group", { name: parent.id })).not.toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: labels.title })).toHaveValue(
      "A draft outside the filter",
    );
    expect(screen.getByRole("button", { name: messages.common.save })).toBeEnabled();

    hooks.tasks.mockReturnValue({
      data: { ...fixture, tasks: [{ ...parent, archived_at: today }, child] },
    });
    refresh();
    expect(screen.getByRole("textbox", { name: labels.title })).toHaveValue(
      "A draft outside the filter",
    );
    expect(screen.getByRole("button", { name: messages.common.save })).toBeDisabled();
    expect(hooks.update).not.toHaveBeenCalled();
  });

  it.each([undefined, () => true])(
    "stops creation at the default subtask depth even when edit is available (%s)",
    async (canCreateInPlacement) => {
      show({ canCreateInPlacement });
      const title = () => row(child).getByRole("button", { name: `HOME-2 ${child.title}` });
      fireEvent.keyDown(title(), { key: "F2" });
      await act(async () =>
        fireEvent.keyDown(row(child).getByRole("textbox", { name: labels.title }), {
          key: "Enter",
          shiftKey: true,
        }),
      );
      expect(title()).toBeVisible();
      expect(row(child).queryByRole("textbox")).not.toBeInTheDocument();
      expect(hooks.update).not.toHaveBeenCalled();
    },
  );

  it("allows siblings at the default depth limit when team settings are absent", async () => {
    const tasks = [parent, child].map((task) => ({ ...task, project_id: "project" }));
    hooks.tasks.mockReturnValue({ data: { ...fixture, tasks, teams: [] } });
    show({ tasks, canCreateInPlacement: () => true });
    const title = () => row(child).getByRole("button", { name: `HOME-2 ${child.title}` });
    const rename = () => row(child).getByRole("textbox", { name: labels.title });
    fireEvent.keyDown(title(), { key: "F2" });
    await act(async () => fireEvent.keyDown(rename(), { key: "Enter", shiftKey: true }));
    expect(title()).toBeVisible();
    expect(row(child).queryByRole("textbox")).not.toBeInTheDocument();

    fireEvent.keyDown(title(), { key: "F2" });
    await act(async () => fireEvent.keyDown(rename(), { key: "Enter" }));
    const sibling = row(child).getByRole("textbox", { name: labels.newSubtask });
    fireEvent.change(sibling, { target: { value: "Pack spare brushes" } });
    await act(async () =>
      fireEvent.click(row(child).getByRole("button", { name: messages.common.save })),
    );
    expect(hooks.update).toHaveBeenCalledExactlyOnceWith({
      type: "create",
      title: "Pack spare brushes",
      teamId: child.team_id,
      requestId: expect.any(String),
      fields: { parent_task_id: parent.id },
      requireLinkedProjectTeam: true,
    });
  });

  it.each([true, false])(
    "moves between titles without capturing arrows at the ends (provider = %s)",
    async (provider) => {
      show({ provider });
      const first = row().getByRole("button", { name: `HOME-1 ${parent.title}` });
      const last = row(child).getByRole("button", { name: `HOME-2 ${child.title}` });
      act(() => first.focus());
      expect(fireEvent.keyDown(first, { key: "ArrowUp" })).toBe(true);
      expect(first).toHaveFocus();
      expect(fireEvent.keyDown(first, { key: "ArrowDown" })).toBe(false);
      await waitFor(() => expect(last).toHaveFocus());
      expect(fireEvent.keyDown(last, { key: "ArrowDown" })).toBe(true);
      expect(last).toHaveFocus();
      expect(fireEvent.keyDown(last, { key: "ArrowUp" })).toBe(false);
      await waitFor(() => expect(first).toHaveFocus());
    },
  );

  it("leaves arrow keys and F2 alone for a standalone task outside any list", () => {
    show({ provider: false, withinList: false, tasks: [parent] });
    const title = row().getByRole("button", { name: `HOME-1 ${parent.title}` });
    act(() => title.focus());
    expect(fireEvent.keyDown(title, { key: "F2" })).toBe(true);
    expect(fireEvent.keyDown(title, { key: "ArrowDown" })).toBe(true);
    expect(title).toHaveFocus();
    expect(row().queryByRole("textbox")).not.toBeInTheDocument();
  });

  it("guards moving focus by arrow keys while another task has an unsaved rename", async () => {
    const third = { ...child, id: "third", number: 3, title: "Pack markers" };
    hooks.tasks.mockReturnValue({ data: { ...fixture, tasks: [parent, child, third] } });
    show({ tasks: [parent, child, third] });
    fireEvent.keyDown(row().getByRole("button", { name: `HOME-1 ${parent.title}` }), { key: "F2" });
    fireEvent.change(row().getByRole("textbox", { name: labels.title }), {
      target: { value: "Updated workshop props" },
    });
    const from = row(child).getByRole("button", { name: `HOME-2 ${child.title}` });
    const next = row(third).getByRole("button", { name: `HOME-3 ${third.title}` });
    act(() => from.focus());
    fireEvent.keyDown(from, { key: "ArrowDown" });
    const prompt = within(screen.getByRole("dialog", { name: labels.inlineUnsaved }));
    expect(next).not.toHaveFocus();
    expect(hooks.update).not.toHaveBeenCalled();
    fireEvent.click(prompt.getByRole("button", { name: labels.discardInline }));
    await waitFor(() => expect(next).toHaveFocus());
    expect(row().queryByRole("textbox")).not.toBeInTheDocument();
  });

  it("uses arrow navigation without intercepting F2 on a busy or read-only row", async () => {
    const { refresh } = show();
    const parentTitle = row().getByRole("button", { name: `HOME-1 ${parent.title}` });
    const childTitle = row(child).getByRole("button", { name: `HOME-2 ${child.title}` });
    act(() => parentTitle.focus());
    fireEvent.keyDown(parentTitle, { key: "ArrowDown" });
    await waitFor(() => expect(childTitle).toHaveFocus());
    hooks.taskMutation.mockReturnValue({ ...hooks.taskMutation(), isPending: true });
    refresh();
    expect(fireEvent.keyDown(childTitle, { key: "F2" })).toBe(true);
    hooks.taskMutation.mockReturnValue({ ...hooks.taskMutation(), isPending: false });
    hooks.tasks.mockReturnValue({ data: fixture, isError: true });
    refresh();
    expect(fireEvent.keyDown(childTitle, { key: "F2" })).toBe(true);
    expect(row(child).queryByRole("textbox")).not.toBeInTheDocument();
  });

  it("only presents a draft write error in the editor and keeps other action errors on the list", () => {
    const { refresh } = show();
    fireEvent.keyDown(row().getByRole("button", { name: `HOME-1 ${parent.title}` }), { key: "F2" });
    hooks.taskMutation.mockReturnValue({
      ...hooks.taskMutation(),
      error: new TimeTaskError("PT409"),
    });
    refresh();
    expect(row().getByRole("alert")).toHaveTextContent(labels.stale);
    expect(screen.getAllByRole("alert")).toHaveLength(1);

    hooks.taskMutation.mockReturnValue({ ...hooks.taskMutation(), error: null });
    hooks.featureMutation.mockReturnValue({
      ...hooks.featureMutation(),
      error: new TimeTaskError("42501"),
    });
    refresh();
    expect(row().queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent(labels.saveError);
  });

  it("guards project navigation while a changed title is open and releases the guard on unmount", () => {
    const leaveGuard = React.createRef<LeaveInlineTask>();
    const navigate = vi.fn();
    const { refresh, unmount } = show({ leaveGuard });
    fireEvent.keyDown(row().getByRole("button", { name: `HOME-1 ${parent.title}` }), { key: "F2" });
    fireEvent.change(row().getByRole("textbox", { name: labels.title }), {
      target: { value: "Unsaved title" },
    });
    const replacement = React.createRef<LeaveInlineTask>();
    refresh(replacement);
    expect(leaveGuard.current).toBeNull();
    act(() => replacement.current?.(navigate));
    const prompt = within(screen.getByRole("dialog", { name: labels.inlineUnsaved }));
    expect(navigate).not.toHaveBeenCalled();
    fireEvent.click(prompt.getByRole("button", { name: labels.discardInline }));
    expect(navigate).toHaveBeenCalledOnce();
    expect(row().getByRole("button", { name: `HOME-1 ${parent.title}` })).toBeVisible();
    unmount();
    expect(replacement.current).toBeNull();
  });

  it.each([
    [[{ ...data.teams[0], id: "other", key: "OTHER" }, ...data.teams], "HOME-1"],
    [[], parent.id],
  ] as const)("keeps standalone rows readable with available teams %j", (teams, identifier) => {
    timer();
    const { onOpen } = show({
      workspace: { ...data, teams: [...teams] },
      provider: false,
      tasks: [parent],
    });
    expect(statusButton()).toBeDisabled();
    expect(statusButton()).toHaveAttribute("title", labels.unknownStatus);
    expect(timerButton()).toBeDisabled();
    expect(row().getByText("—")).toBeVisible();
    expect(row().getByText(messages.common.loading)).toBeVisible();
    expect(row().queryByText(trackingText.recordUnavailable)).not.toBeInTheDocument();
    expect(
      row().getByRole("button", { name: labels.taskActions.replace("{title}", parent.title) }),
    ).toBeEnabled();
    expect(
      row().queryByRole("button", { name: `${labels.edit} ${parent.title}` }),
    ).not.toBeInTheDocument();
    fireEvent.click(row().getByRole("button", { name: `${identifier} ${parent.title}` }));
    expect(onOpen).toHaveBeenCalledOnce();
  });

  it("shows an existing row while its workflow and schedule are still loading", () => {
    hooks.tasks.mockReturnValue({ isPending: true });
    hooks.plan.mockReturnValue({ isPending: true });
    const { refresh } = show({ tasks: [parent] });
    expect(statusButton()).toBeDisabled();
    expect(statusButton()).toHaveAttribute("title", labels.unknownStatus);
    expect(row().getByText(messages.common.loading)).toBeVisible();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();

    hooks.tasks.mockReturnValue({ data: fixture });
    hooks.plan.mockReturnValue({ data: [] });
    refresh();
    expect(statusButton()).toBeEnabled();
    expect(row().getByText("—")).toBeVisible();
  });

  it.each([
    ["guest", { me: { ...data.me, role: "guest" } }, parent, false],
    ["agent", { me: { ...data.me, kind: "agent" } }, parent, false],
    ["inactive", { me: { ...data.me, status: "deactivated" } }, parent, false],
    ["different team", { links: [{ ...data.links[0], member_id: "someone-else" }] }, parent, false],
    ["archived team", { teams: [{ ...data.teams[0], archived_at: today }] }, parent, false],
    ["archived task", {}, { ...parent, archived_at: today }, false],
    ["stale permissions", {}, parent, true],
  ] satisfies [string, Partial<TimeWorkspace>, TimeTask, boolean][])(
    "keeps tasks read-only for %s",
    (_, overrides, item, readError) => {
      hooks.tasks.mockReturnValue({ data: fixture, isError: readError });
      const { run } = timer();
      show({ workspace: { ...data, ...overrides }, tasks: [item] });
      expect(statusButton()).toBeDisabled();
      expect(timerButton()).toBeDisabled();
      expect(
        row().queryByRole("button", { name: `${labels.edit} ${parent.title}` }),
      ).not.toBeInTheDocument();
      fireEvent.click(statusButton());
      fireEvent.click(timerButton());
      expect(hooks.complete).not.toHaveBeenCalled();
      expect(run).not.toHaveBeenCalled();
    },
  );

  it.each([
    ["a loading feature query", { isError: false }, fixture.states],
    ["a failed feature query", { isError: true, data: { relations: [] } }, fixture.states],
    [
      "only another team's default",
      { isError: false, data: { relations: [] } },
      [openState, { ...doneState, team_id: "other" }],
    ],
    [
      "a nondefault destination",
      { isError: false, data: { relations: [] } },
      [openState, { ...doneState, is_type_default: false }],
    ],
    [
      "a duplicated task",
      { isError: false, data: { relations: [] } },
      [{ ...openState, is_duplicate_state: true }, doneState],
    ],
  ])(
    "prevents a status transition with %s while retaining the task actions",
    (_, featureQuery, states) => {
      hooks.features.mockReturnValue(featureQuery);
      hooks.tasks.mockReturnValue({ data: { ...fixture, states } });
      show({ tasks: [parent] });
      expect(statusButton()).toBeDisabled();
      expect(row().getByRole("button", { name: `${labels.edit} ${parent.title}` })).toBeEnabled();
      expect(hooks.complete).not.toHaveBeenCalled();
    },
  );

  it.each([
    ["a pending rename", true, false, false],
    ["a pending completion", false, true, false],
    ["an offline workspace", false, false, true],
  ])("pauses row writes for %s", (_, updating, completing, offline) => {
    hooks.taskMutation.mockReturnValue({ ...hooks.taskMutation(), isPending: updating });
    hooks.featureMutation.mockReturnValue({ ...hooks.featureMutation(), isPending: completing });
    hooks.offline.mockReturnValue(offline);
    timer();
    show();
    expect(statusButton()).toBeDisabled();
    expect(timerButton()).toBeDisabled();
    expect(row().getByRole("button", { name: `${labels.edit} ${parent.title}` })).toBeDisabled();
    expect(
      row().getByRole("button", { name: labels.taskActions.replace("{title}", parent.title) }),
    ).toBeDisabled();
  });

  it("uses current aliases when a team key is unavailable and falls back to the task ID", () => {
    hooks.tasks.mockReturnValue({
      data: {
        ...fixture,
        identifiers: [
          { task_id: parent.id, identifier: "NEW-7", is_current: true },
          { task_id: parent.id, identifier: "OLD-1", is_current: false },
        ],
      },
    });
    show({ workspace: { ...data, teams: [] } });
    expect(row().getByRole("button", { name: `NEW-7 ${parent.title}` })).toBeVisible();
    expect(row(child).getByRole("button", { name: `${child.id} ${child.title}` })).toBeVisible();
  });

  it("reopens a canceled task with the team's unstarted default", async () => {
    show({ tasks: [canceledTask] });
    const reopen = statusButton(labels.reopenTask);
    expect(reopen).toHaveAttribute("title", labels.workflow.canceled);
    expect(reopen.querySelector("svg")).toHaveClass("text-destructive");
    expect(row().getByText(parent.title)).toHaveClass("line-through");
    fireEvent.click(reopen);
    await waitFor(() =>
      expect(hooks.update).toHaveBeenCalledExactlyOnceWith({
        type: "update",
        id: parent.id,
        revision: parent.revision,
        patch: { state_id: openState.id },
      }),
    );
    expect(hooks.complete).not.toHaveBeenCalled();
    expect(hooks.reset).toHaveBeenCalledOnce();
    expect(hooks.resetFeatures).toHaveBeenCalledOnce();
  });

  it.each([
    [{ ...parent, state_id: doneState.id }, labels.workflow.done, "text-teal-700"],
    [{ ...parent, completed_at: today }, openState.name, "text-teal-700"],
    [{ ...parent, canceled_at: today }, openState.name, "text-destructive"],
  ] as const)("keeps the terminal state visible for $0", (task, status, color) => {
    show({ tasks: [task] });
    expect(statusButton(labels.reopenTask).querySelector("svg")).toHaveClass(color);
    expect(row().getByText(status)).toBeVisible();
    expect(row().getByText(task.title)).toHaveClass("line-through");
  });

  it("shows a blocked transition, ignores invisible or closed blockers and waits for confirmation", async () => {
    const blocking = { ...child, id: "blocking", parent_task_id: null };
    const second = { ...blocking, id: "second", title: "Check the hinges", number: 3 };
    const hidden = { ...blocking, id: "archived", title: "Archived blocker", archived_at: today };
    const closed = {
      ...blocking,
      id: "complete",
      title: "Resolved blocker",
      state_id: doneState.id,
    };
    const related = { ...blocking, id: "related", title: "Related reference" };
    const blockers = [blocking.id, hidden.id, second.id, closed.id, "missing"];
    hooks.features.mockReturnValue({
      data: {
        relations: [
          ...blockers.map((task_id) => ({ type: "blocks", task_id, related_task_id: parent.id })),
          { type: "related", task_id: related.id, related_task_id: parent.id },
        ],
      },
    });
    hooks.tasks.mockReturnValue({
      data: { ...fixture, tasks: [parent, blocking, hidden, second, closed, related] },
    });
    show({ tasks: [parent] });
    fireEvent.click(statusButton());
    const blocked = within(screen.getByRole("dialog", { name: labels.taskBlocked }));
    expect(blocked.getAllByRole("listitem").map(({ textContent }) => textContent)).toEqual([
      "HOME-2 · Pack brushes",
      "HOME-3 · Check the hinges",
    ]);
    expect(hooks.complete).not.toHaveBeenCalled();
    fireEvent.click(blocked.getByRole("button", { name: messages.common.cancel }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    fireEvent.click(statusButton());
    fireEvent.click(
      within(screen.getByRole("dialog")).getByRole("button", { name: labels.continueTransition }),
    );
    expect(await screen.findByText(labels.completionSaved)).toBeVisible();
    expect(hooks.complete).toHaveBeenCalledExactlyOnceWith({
      type: "complete",
      taskId: parent.id,
      revision: parent.revision,
      stateId: doneState.id,
      mode: undefined,
    });
  });

  it("keeps a family choice when the server reports a newer open subtask and then completes all", async () => {
    hooks.tasks.mockReturnValue({
      data: {
        ...fixture,
        tasks: [
          parent,
          { ...child, archived_at: today },
          { ...child, id: "done-child", state_id: doneState.id },
        ],
        teams: [],
      },
    });
    hooks.complete.mockRejectedValueOnce(new TimeTaskError("PT422"));
    show({ tasks: [parent] });
    fireEvent.click(statusButton());
    const dialog = within(await screen.findByRole("dialog", { name: labels.completeParent }));
    expect(dialog.getByText("This task has 0 open subtasks.")).toBeVisible();
    fireEvent.click(dialog.getByRole("button", { name: labels.completeAll }));
    expect(await screen.findByText(labels.completionSaved)).toBeVisible();
    expect(hooks.complete).toHaveBeenLastCalledWith({
      type: "complete",
      taskId: parent.id,
      revision: parent.revision,
      stateId: doneState.id,
      mode: "all",
    });
  });

  it("keeps a failed undo available and dismisses it only after the retry succeeds", async () => {
    hooks.complete.mockResolvedValueOnce("receipt").mockRejectedValueOnce(new Error("unavailable"));
    const { refresh } = show();
    fireEvent.click(statusButton(labels.completeTask, child));
    const undo = await screen.findByRole("button", { name: labels.undoCompletion });
    hooks.offline.mockReturnValue(true);
    refresh();
    expect(undo).toBeDisabled();
    hooks.offline.mockReturnValue(false);
    hooks.taskMutation.mockReturnValue({ ...hooks.taskMutation(), isPending: true });
    refresh();
    expect(undo).toBeDisabled();
    hooks.taskMutation.mockReturnValue({ ...hooks.taskMutation(), isPending: false });
    refresh();
    await act(async () => fireEvent.click(undo));
    expect(undo).toBeVisible();
    await act(async () => fireEvent.click(undo));
    expect(screen.queryByRole("button", { name: labels.undoCompletion })).not.toBeInTheDocument();
    expect(hooks.complete).toHaveBeenNthCalledWith(2, {
      type: "undoCompletion",
      completionId: "receipt",
    });
  });

  it("does not offer undo for a completion without a receipt", async () => {
    hooks.complete.mockResolvedValue(null);
    show();
    await act(async () => fireEvent.click(statusButton(labels.completeTask, child)));
    expect(hooks.complete).toHaveBeenCalledOnce();
    expect(screen.queryByText(labels.completionSaved)).not.toBeInTheDocument();
  });

  it("does not turn a non-family rejection into a family confirmation", async () => {
    hooks.complete.mockRejectedValueOnce(new TimeTaskError("42501"));
    show();
    await act(async () => fireEvent.click(statusButton(labels.completeTask, child)));
    expect(hooks.complete).toHaveBeenCalledOnce();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: labels.undoCompletion })).not.toBeInTheDocument();
  });

  it.each([
    [new TimeTaskError("PT409"), null, labels.stale],
    [null, new TimeTaskError("42501"), labels.saveError],
    [null, new Error("network"), labels.saveError],
    [Object.assign(new Error("transport error"), { code: "PT409" }), null, labels.saveError],
  ] as const)(
    "uses the matching error message for a failed task write",
    (updateError, featureError, message) => {
      hooks.taskMutation.mockReturnValue({ ...hooks.taskMutation(), error: updateError });
      hooks.featureMutation.mockReturnValue({ ...hooks.featureMutation(), error: featureError });
      show();
      expect(screen.getByRole("alert")).toHaveTextContent(message);
    },
  );

  it.each([
    ["running", labels.inFocus],
    ["paused", trackingText.paused],
  ] as const)("shows the %s focus marker only on the active row", (status, marker) => {
    timer({ status, sessions: [session(parent.id)] });
    show();
    const active = row().getByRole("button", { name: `HOME-1 ${parent.title}` });
    const other = row(child).getByRole("button", { name: `HOME-2 ${child.title}` });
    expect(within(active).getByText(marker)).toBeVisible();
    expect(active.parentElement).toHaveClass("bg-primary/5");
    expect(within(other).queryByText(marker)).not.toBeInTheDocument();
    expect(other.parentElement).not.toHaveClass("bg-primary/5");
  });

  it("starts an unambiguous linked slot without opening the task", () => {
    const run = vi.fn();
    const open = vi.fn();
    const date = new Date().toISOString().slice(0, 10);
    hooks.timer.mockReturnValue({
      show: true,
      query: { data: { state: null, sessions: [] } },
      run,
      open,
    });
    hooks.plan.mockReturnValue({
      data: [
        {
          id: "slot",
          task_id: parent.id,
          plan_date: date,
          starts_at: `${date}T10:00:00Z`,
          duration_minutes: 30,
          time_zone: "UTC",
          time_mode: "timed",
          sort_order: 0,
        },
      ],
    });
    const { onOpen } = show();
    fireEvent.click(
      screen.getByRole("button", { name: `${messages.time.tracking.start} · ${parent.title}` }),
    );
    expect(run).toHaveBeenCalledExactlyOnceWith({
      type: "start",
      task_id: parent.id,
      plan_id: "slot",
    });
    expect(open).not.toHaveBeenCalled();
    expect(onOpen).not.toHaveBeenCalled();
  });

  it.each([
    ["running", false, trackingText.pause, "pause"],
    ["running", true, trackingText.pauseAll, "pause"],
    ["paused", false, trackingText.resume, "resume"],
    ["paused", true, trackingText.resumeAll, "resume"],
  ] as const)(
    "controls a %s timer group with multiple tasks = %s",
    (status, multiple, label, action) => {
      const active = multiple ? [session(parent.id), session(child.id)] : [session(parent.id)];
      const { run, open } = timer({
        status,
        sessions: [
          ...active,
          session(child.id, { finished_at: today }),
          session(child.id, { deleted_at: today }),
          session(child.id, { parallel_group_id: "old" }),
        ],
      });
      hooks.plan.mockReturnValue({ isError: true });
      show();
      expect(timerButton(label)).toBeEnabled();
      expect(timerButton(label).querySelector("svg")).toHaveClass(
        action === "pause" ? "lucide-pause" : "lucide-play",
      );
      fireEvent.click(timerButton(label));
      expect(run).toHaveBeenCalledExactlyOnceWith({ type: action });
      expect(open).not.toHaveBeenCalled();
    },
  );

  it.each([
    ["paused group", "paused", parent, [], "switch"],
    ["closed task", undefined, canceledTask, [], "start"],
    ["overlapping slots", undefined, parent, [slot("first"), slot("second")], "start"],
  ] as const)(
    "uses the picker for %s without starting any record",
    (_, status, task, plans, mode) => {
      const { run, open } = timer({ status, sessions: status ? [session(child.id)] : [] });
      hooks.plan.mockReturnValue({ data: plans });
      show({ tasks: [task] });
      fireEvent.click(
        timerButton(status === "paused" ? trackingText.switchAndStart : trackingText.start),
      );
      expect(open).toHaveBeenCalledExactlyOnceWith({
        kind: "picker",
        mode,
        target: { taskId: parent.id },
      });
      expect(run).not.toHaveBeenCalled();
    },
  );

  it.each([undefined, "running"] as const)(
    "starts or switches once with an unplanned task from %s",
    (status) => {
      const { run, open } = timer({ status, sessions: [session(child.id)] });
      hooks.plan.mockReturnValue({ data: [slot("tomorrow", { plan_date: "2027-01-03" })] });
      show();
      fireEvent.click(timerButton());
      expect(run).toHaveBeenCalledExactlyOnceWith({
        type: status ? "switch" : "start",
        task_id: parent.id,
      });
      expect(open).not.toHaveBeenCalled();
    },
  );

  it.each([
    [{ pending: true }, { data: [] }],
    [{ loading: true }, { data: [] }],
    [{}, { isPending: true }],
    [{}, { isError: true }],
  ] as const)(
    "prevents start while the timer or schedule is pending or unavailable",
    (options, query) => {
      const { run, open } = timer(options);
      hooks.plan.mockReturnValue(query);
      show();
      expect(timerButton()).toBeDisabled();
      fireEvent.click(timerButton());
      expect(run).not.toHaveBeenCalled();
      expect(open).not.toHaveBeenCalled();
    },
  );

  it("keeps schedule information visible and removes the timer and work controls when tracking is off", () => {
    timer({ show: false });
    const noClock = slot("untimed", {
      starts_at: null,
      duration_minutes: null,
      time_mode: "date_only",
    });
    hooks.plan.mockReturnValue({ data: [noClock] });
    show({ tasks: [parent] });
    expect(row().getByText(labels.onThisDay)).toBeVisible();
    expect(
      row().queryByRole("button", { name: `${trackingText.start} · ${parent.title}` }),
    ).not.toBeInTheDocument();
    expect(row().queryByTitle(trackingText.today)).not.toBeInTheDocument();
    expect(hooks.work).toHaveBeenCalledWith(undefined, data.me.id, today, 30_000);
  });

  it("shows a single slot with a known start and no end without a more-slots action", () => {
    hooks.plan.mockReturnValue({ data: [slot("start-only", { duration_minutes: null })] });
    show({ tasks: [parent] });
    const schedule = row().getByRole("button", {
      name: `${messages.time.taskWeek.plannedSlots} · ${parent.title}`,
    });
    expect(schedule).toHaveTextContent("10:00");
    expect(schedule).not.toHaveTextContent(/–\d|\+\d/);
  });

  it("uses the next local midnight for an untimed slot and keeps the due date separate", () => {
    const due = { ...parent, due_date: "2027-01-10" };
    hooks.plan.mockReturnValue({
      data: [
        slot("dated", {
          plan_date: "2027-01-03",
          time_zone: "Pacific/Kiritimati",
          time_mode: "all_day",
          starts_at: null,
          duration_minutes: null,
        }),
        slot("far", { starts_at: `${today}T18:00:00Z` }),
      ],
    });
    const { onOpen } = show({ tasks: [due] });
    const schedule = row().getByRole("button", {
      name: `${messages.time.taskWeek.plannedSlots} · ${parent.title}`,
    });
    expect(schedule).toHaveTextContent("Jan 3, 2027");
    expect(schedule).toHaveTextContent("All day");
    expect(row().getByText("Jan 10, 2027").parentElement).toHaveTextContent(labels.dueDate);
    expect(schedule).toHaveTextContent("+1");
    fireEvent.click(schedule);
    const slots = screen.getByRole("dialog", { name: messages.time.taskWeek.plannedSlots });
    expect(within(slots).getAllByRole("listitem")).toHaveLength(2);
    expect(onOpen).not.toHaveBeenCalled();
  });

  it("ranks the nearest slot using earlier time, manual order and then ID, without hidden slots", () => {
    const early = `${today}T11:00:00Z`;
    hooks.plan.mockReturnValue({
      data: [
        slot("future", { starts_at: `${today}T13:00:00Z`, sort_order: -1 }),
        slot("hidden", { starts_at: `${today}T12:00:00Z`, hidden_by_series: true }),
        slot("later-distant", { starts_at: `${today}T15:00:00Z` }),
        slot("0-later-order", { starts_at: early, sort_order: 2, duration_minutes: 15 }),
        slot("z", { starts_at: early, duration_minutes: 20 }),
        slot("a", { starts_at: early, duration_minutes: 45 }),
        slot("no-task", { task_id: null, starts_at: `${today}T12:00:00Z` }),
      ],
    });
    show();
    expect(row().getByText(/11:00–11:45/)).toBeVisible();
    expect(
      row().getByRole("button", {
        name: `${messages.time.taskWeek.plannedSlots} · ${parent.title}`,
      }),
    ).toHaveTextContent("+4");
    expect(row(child).getByText("—")).toBeVisible();
  });

  it("does not replace a failed schedule or work query with a confirmed zero", () => {
    timer();
    hooks.plan.mockReturnValue({ isError: true });
    hooks.work.mockReturnValue({ query: { isError: true }, slices: [], now: 0 });
    const { refresh } = show();
    expect(row().getByText(messages.time.planner.loadError)).toBeVisible();
    expect(row().getByText(trackingText.recordUnavailable)).toBeVisible();
    expect(row().queryByTitle(trackingText.today)).not.toBeInTheDocument();

    hooks.plan.mockReturnValue({ isPending: true });
    hooks.work.mockReturnValue({ query: { isSuccess: false }, slices: [], now: 0 });
    refresh();
    expect(row().getAllByText(messages.common.loading)).toHaveLength(2);
  });

  it("merges overlapping intervals by task and ignores work without an assigned task", () => {
    timer();
    const slice = (taskId: string | null, from: number, to: number) => ({
      record: { session: { task_id: taskId }, source: "manual" },
      from,
      to,
    });
    hooks.work.mockReturnValue({
      query: { isSuccess: true },
      now: 200_000,
      slices: [
        slice(parent.id, 0, 30_000),
        slice(parent.id, 10_000, 55_000),
        slice(child.id, 0, 60_000),
        slice(null, 0, 200_000),
      ],
    });
    show();
    expect(row().getByTitle(trackingText.today)).toHaveTextContent("55s");
    expect(row(child).getByTitle(trackingText.today)).toHaveTextContent("1 min");
  });

  it("refreshes the selected day's slot and work after local midnight and cleans up the clock", () => {
    vi.useRealTimers();
    vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] });
    vi.setSystemTime(new Date(`${today}T04:59:50Z`));
    const { run } = timer();
    hooks.plan.mockReturnValue({ data: [slot("after-midnight")] });
    const workspace = { ...data, settings: { ...data.settings, time_zone: "America/New_York" } };
    const mounted = render(
      <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
        <ProjectTaskRowsProvider data={workspace}>
          <ProjectTaskRow data={workspace} task={parent} onOpen={vi.fn()} />
        </ProjectTaskRowsProvider>
      </NextIntlClientProvider>,
    );
    expect(hooks.plan).toHaveBeenCalledWith(workspace.workspace.id, {
      memberId: workspace.me.id,
      openOnly: true,
    });
    expect(hooks.work).toHaveBeenLastCalledWith(
      workspace.workspace.id,
      workspace.me.id,
      "2027-01-01",
      30_000,
    );
    act(() => vi.advanceTimersByTime(30_000));
    expect(hooks.work).toHaveBeenLastCalledWith(
      workspace.workspace.id,
      workspace.me.id,
      today,
      30_000,
    );
    fireEvent.click(
      screen.getByRole("button", { name: `${trackingText.start} · ${parent.title}` }),
    );
    expect(run).toHaveBeenCalledExactlyOnceWith({
      type: "start",
      task_id: parent.id,
      plan_id: "after-midnight",
    });
    mounted.unmount();
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each([
    ["en", "0s", "20 min"],
    ["ru", "0 с", "20 мин"],
  ] as const)("shows compact recorded time in %s", (locale, zero, twentyMinutes) => {
    hooks.timer.mockReturnValue({ show: true, query: {} });
    hooks.work.mockReturnValue({
      query: { isSuccess: true },
      now: 1_201_000,
      slices: [
        {
          record: { session: { task_id: child.id }, source: "manual" },
          from: 1_000,
          to: 1_201_000,
        },
      ],
    });
    show({ locale });
    expect(screen.getByText(zero)).toBeInTheDocument();
    expect(screen.getByText(twentyMinutes)).toBeInTheDocument();
  });
});
