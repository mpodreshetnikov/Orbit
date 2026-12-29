import React from "react";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { TaskFeatureAction } from "@/hooks/use-time-task-features";
import type { TimeTask, TimeTaskDetail } from "@/hooks/use-time-tasks";
import messages from "@/messages/en.json";
import { TimeTasks } from "./tasks";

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
  id: "member-a",
  display_name: "Ana",
  handle: "ana",
  kind: "human",
  status: "active",
  role: "owner",
};
const makeTask = (id: string, title: string, patch: Partial<TimeTask> = {}): TimeTask => ({
  id,
  team_id: "team-a",
  number: id === "parent" ? 1 : id === "child" ? 2 : 3,
  title,
  state_id: "todo",
  project_id: null,
  direction_id: null,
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
const parent = makeTask("parent", "Prepare garden");
const child = makeTask("child", "Buy seeds", { parent_task_id: parent.id });
const blocker = makeTask("blocker", "Order soil");
const states = [
  {
    id: "todo",
    team_id: "team-a",
    name: "Todo",
    type: "unstarted",
    color: "slate",
    position: 0,
    is_type_default: true,
  },
  {
    id: "done",
    team_id: "team-a",
    name: "Done",
    type: "completed",
    color: "green",
    position: 1,
    is_type_default: true,
  },
];
const detail = (task: TimeTask): TimeTaskDetail => ({
  id: task.id,
  title: task.title,
  description: null,
  revision: task.revision,
  state_id: task.state_id,
  priority: task.priority,
  estimate: task.estimate,
  due_date: task.due_date,
  assignee_member_id: task.assignee_member_id,
});
const workspace = {
  workspace: { id: "workspace-a", name: "Family", time_zone: "UTC", mode: "family" },
  me: member,
  members: [member],
  teams: [{ id: "team-a", key: "HOME", name: "Home", color_index: 0, archived_at: null }],
  links: [{ member_id: member.id, team_id: "team-a", team_role: "team_admin" }],
  settings: {
    time_zone: "UTC",
    closed_on_top: false,
    show_time_tracking: true,
    default_team_id: "team-a",
  },
};
const high = {
  id: "high",
  workspace_id: "workspace-a",
  team_id: "team-a",
  parent_label_id: "priority",
  name: "High",
  color: "#FF0000",
  is_group: false,
  archived_at: null,
  revision: 1,
};
const normal = { ...high, id: "normal", name: "Normal", color: "#00FF00" };
const labelGroup = {
  ...high,
  id: "priority",
  parent_label_id: null,
  name: "Priority",
  is_group: true,
};

function show(
  options: {
    tasks?: TimeTask[];
    assignments?: { task_id: string; label_id: string }[];
    relations?: {
      id: string;
      task_id: string;
      related_task_id: string;
      type: "blocks" | "related" | "duplicate";
    }[];
  } = {},
) {
  const mutateAsync = vi.fn(async (_action: TaskFeatureAction) => "receipt-a");
  const reset = vi.fn();
  const tasks = options.tasks ?? [parent, child];
  hooks.useTimeTasks.mockReturnValue({
    data: {
      tasks,
      identifiers: tasks.map((task) => ({
        task_id: task.id,
        identifier: `HOME-${task.number}`,
        is_current: true,
      })),
      states,
      teams: [
        {
          id: "team-a",
          estimate_unit: "points_linear",
          triage_enabled: false,
          subtask_max_depth: 1,
        },
      ],
    },
    isError: false,
    isPending: false,
    refetch: vi.fn(),
  });
  hooks.useTimeTaskDetail.mockImplementation((_workspaceId: string, id?: string) => ({
    data: id ? detail(tasks.find((task) => task.id === id) ?? tasks[0]) : undefined,
    isError: false,
    isPending: false,
    refetch: vi.fn(),
  }));
  hooks.useTimeTaskReference.mockReturnValue({ data: null, isFetching: false });
  hooks.useTimeTaskMutation.mockReturnValue({
    mutateAsync: vi.fn(),
    reset: vi.fn(),
    isPending: false,
    isError: false,
    error: null,
  });
  hooks.useTimeCatalog.mockReturnValue({
    data: { projects: [], directions: [], goals: [], teams: [] },
    isError: false,
    refetch: vi.fn(),
  });
  const features = {
    query: {
      data: {
        labels: [labelGroup, high, normal],
        assignments: options.assignments ?? [],
        relations: options.relations ?? [],
      },
      isError: false,
      isPending: false,
    },
    mutation: { mutateAsync, reset, isPending: false, isError: false, error: null },
  };
  render(
    <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
      <TimeTasks data={workspace as never} features={features as never} />
    </NextIntlClientProvider>,
  );
  return { user: userEvent.setup(), mutateAsync, reset };
}

beforeEach(() => {
  hooks.useTimeTasks.mockReset();
  hooks.useTimeTaskDetail.mockReset();
  hooks.useTimeTaskReference.mockReset();
  hooks.useTimeTaskMutation.mockReset();
  hooks.useTimeCatalog.mockReset();
});

describe("Time task feature UI", () => {
  it("keeps labels grouped, removes an assigned label, and creates a cross-task relation", async () => {
    const { user, mutateAsync } = show({
      assignments: [{ task_id: parent.id, label_id: high.id }],
    });
    await user.click(screen.getByText(parent.title, { exact: true }));
    const card = within(screen.getByRole("dialog"));
    expect(card.getAllByText("High", { exact: true })).toHaveLength(2);
    const labelPicker = card.getByRole("combobox", { name: "Assign label", exact: true });
    expect(within(labelPicker).getByRole("option", { name: /Priority · Normal/ })).toBeDisabled();
    await user.click(card.getByRole("button", { name: "Remove label High", exact: true }));
    expect(mutateAsync).toHaveBeenCalledWith({
      type: "setLabel",
      taskId: parent.id,
      revision: 1,
      labelId: high.id,
      assigned: false,
    });

    await user.click(card.getByRole("button", { name: "Add relation", exact: true }));
    const dialogs = screen.getAllByRole("dialog");
    const relation = within(dialogs[dialogs.length - 1]);
    await user.selectOptions(
      relation.getByRole("combobox", { name: "Relation type", exact: true }),
      "blocks",
    );
    await user.click(relation.getByRole("button", { name: /Buy seeds/ }));
    await user.click(relation.getByRole("button", { name: "Link", exact: true }));
    expect(mutateAsync).toHaveBeenLastCalledWith({
      type: "addRelation",
      taskId: parent.id,
      revision: 1,
      relatedId: child.id,
      relation: "blocks",
    });
  });

  it("offers parent-only completion for open children, keeps the child open, and exposes Undo", async () => {
    const { user, mutateAsync } = show();
    await user.click(screen.getByRole("button", { name: "Complete Prepare garden", exact: true }));
    const dialogs = screen.getAllByRole("dialog");
    const choice = within(dialogs[dialogs.length - 1]);
    expect(
      choice.getByRole("heading", { name: "Complete parent task", exact: true }),
    ).toBeVisible();
    expect(choice.getByText("This task has 1 open subtask.")).toBeVisible();
    await user.click(choice.getByRole("button", { name: "Only the parent", exact: true }));
    expect(mutateAsync).toHaveBeenCalledWith({
      type: "complete",
      taskId: parent.id,
      revision: 1,
      stateId: "done",
      mode: "parent",
    });
    await user.selectOptions(screen.getByRole("combobox", { name: "View", exact: true }), "all");
    await user.click(screen.getByText(child.title, { exact: true }).closest("button")!);
    const childCard = within(screen.getByRole("dialog"));
    const childStatus = childCard.getByRole("combobox", { name: "Status", exact: true });
    expect(childStatus.querySelector("option:checked")?.textContent).toBe("Todo");
    await user.keyboard("{Escape}");
    await user.click(screen.getByRole("button", { name: "Undo", exact: true }));
    expect(mutateAsync).toHaveBeenLastCalledWith({
      type: "undoCompletion",
      completionId: "receipt-a",
    });
    await user.click(screen.getByText(parent.title, { exact: true }).closest("button")!);
    const parentCard = within(screen.getByRole("dialog"));
    expect(
      parentCard
        .getByRole("combobox", { name: "Status", exact: true })
        .querySelector("option:checked")?.textContent,
    ).toBe("Todo");
  }, 20_000);

  it("shows a soft blocked warning and only completes after Continue", async () => {
    const single = makeTask("single", "Ship order");
    const { user, mutateAsync } = show({
      tasks: [single, blocker],
      relations: [
        { id: "block-link", task_id: blocker.id, related_task_id: single.id, type: "blocks" },
      ],
    });
    await user.click(screen.getByRole("button", { name: "Complete Ship order", exact: true }));
    const dialogs = screen.getAllByRole("dialog");
    const warning = within(dialogs[dialogs.length - 1]);
    expect(warning.getByRole("heading", { name: "Task is blocked", exact: true })).toBeVisible();
    expect(warning.getByText(/Order soil/)).toBeVisible();
    await user.click(warning.getByRole("button", { name: "Continue", exact: true }));
    expect(mutateAsync).toHaveBeenCalledWith({
      type: "complete",
      taskId: single.id,
      revision: 1,
      stateId: "done",
      mode: undefined,
    });
  }, 20_000);
});
