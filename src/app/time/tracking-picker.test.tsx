import React from "react";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import messages from "@/messages/en.json";
import type { TimeWorkspace } from "@/hooks/use-time-workspace";
import { TrackingPicker } from "./tracking-picker";

const mock = vi.hoisted(() => ({
  plans: vi.fn(),
  tasks: vi.fn(),
  catalog: vi.fn(),
  create: vi.fn(),
  createState: vi.fn(),
}));
vi.mock("@/hooks/use-time-plans", () => ({ useTimePlans: mock.plans }));
vi.mock("@/hooks/use-time-catalog", () => ({ useTimeCatalog: mock.catalog }));
vi.mock("@/hooks/use-time-tasks", () => ({
  useTimeTasks: mock.tasks,
  useTimeTaskMutation: () => ({ ...mock.createState(), mutateAsync: mock.create }),
}));

const data = {
  workspace: { id: "w", time_zone: "UTC" },
  me: { id: "m", role: "owner", kind: "human" },
  settings: { time_zone: "America/New_York", default_team_id: "b" },
  teams: [
    { id: "a", name: "House", key: "A", archived_at: null },
    { id: "b", name: "Garden", key: "B", archived_at: null },
    { id: "c", name: "Archived", key: "C", archived_at: "2026-01-02" },
    { id: "d", name: "Unjoined", key: "D", archived_at: null },
  ],
  links: [
    { member_id: "m", team_id: "a" },
    { member_id: "m", team_id: "b" },
    { member_id: "m", team_id: "c" },
    { member_id: "another", team_id: "d" },
  ],
} as TimeWorkspace;

const review = {
  id: "review",
  number: 2,
  team_id: "a",
  title: "Review delivery",
  updated_at: "2026-01-02T10:00:00Z",
};
const release = {
  id: "release",
  number: 3,
  team_id: "a",
  title: "Release notes",
  updated_at: "2026-01-02T11:00:00Z",
};
const closed = {
  ...review,
  id: "closed",
  number: 4,
  title: "Closed review",
  canceled_at: "2026-01-02T11:00:00Z",
};

function show(props?: Partial<React.ComponentProps<typeof TrackingPicker>>) {
  const submit = vi.fn().mockResolvedValue(false);
  const close = vi.fn();
  const view = render(
    <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
      <TrackingPicker
        data={data}
        mode="start"
        pending={false}
        submit={submit}
        close={close}
        {...props}
      />
    </NextIntlClientProvider>,
  );
  return { ...view, submit, close };
}

const radio = (name: string | RegExp) => screen.getByRole("radio", { name });
const press = async (label: string) => {
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: label }));
  });
};

beforeEach(() => {
  vi.setSystemTime(new Date("2026-01-03T02:00:00Z"));
  mock.tasks.mockReset().mockReturnValue({ data: { tasks: [review, release, closed] } });
  mock.plans.mockReset().mockReturnValue({ data: [] });
  mock.catalog.mockReset().mockReturnValue({ data: { teams: [], projects: [] } });
  mock.create.mockReset().mockResolvedValue("created");
  mock.createState.mockReset().mockReturnValue({});
});

afterEach(() => vi.useRealTimers());

describe("Timer work choices", () => {
  it("uses the member's local day and keeps title and backdating specific to an unassigned start", async () => {
    const { submit } = show();
    expect(mock.plans).toHaveBeenLastCalledWith("w", {
      memberId: "m",
      from: "2026-01-02",
      to: "2026-01-02",
      openOnly: true,
    });
    expect(radio("Without a task")).toBeChecked();
    fireEvent.change(screen.getByLabelText("Work title (optional)"), {
      target: { value: "  Morning coffee  " },
    });
    fireEvent.click(screen.getByText("Start earlier"));
    const minutes = screen.getByLabelText("Minutes ago");
    expect(minutes).toHaveAttribute("max", "720");
    fireEvent.change(minutes, { target: { value: "5" } });
    await press("Start timer");
    expect(submit).toHaveBeenCalledExactlyOnceWith({
      type: "start",
      title: "Morning coffee",
      started_ago: 5,
    });
  });

  it("limits choices to active joined teams, orders tasks by update time and searches by identifier", () => {
    mock.tasks.mockReturnValue({
      data: {
        tasks: [
          review,
          release,
          closed,
          { ...review, id: "garden", team_id: "b", title: "Garden review" },
          { ...review, id: "archived", title: "Archived task", archived_at: "2026-01-02" },
          { ...review, id: "archived-team", team_id: "c", title: "Archived team task" },
          { ...review, id: "foreign", team_id: "d", title: "Unjoined task" },
        ],
      },
    });
    mock.plans.mockReturnValue({
      data: [
        { id: "p1", team_id: "a", task_id: review.id, title: "Review slot" },
        { id: "p2", team_id: "d", title: "Unjoined plan" },
        { id: "p3", team_id: "a", task_id: closed.id, title: "Closed work slot" },
      ],
    });
    show();
    expect(
      screen.queryByRole("radio", { name: /Archived|Unjoined|Closed/ }),
    ).not.toBeInTheDocument();
    expect(screen.getAllByRole("radio").map((el) => el.getAttribute("value"))).toEqual([
      "none",
      "new",
      "plan:p1",
      "task:release",
      "task:review",
      "task:garden",
    ]);
    const team = screen.getByRole("combobox", { name: "Team" });
    expect(
      within(team).queryByRole("option", { name: /Archived|Unjoined/ }),
    ).not.toBeInTheDocument();
    fireEvent.change(team, { target: { value: "a" } });
    expect(screen.queryByRole("radio", { name: /Garden review/ })).not.toBeInTheDocument();
    const search = screen.getByRole("searchbox", { name: "Search by task name or identifier" });
    fireEvent.change(search, { target: { value: "  a-3  " } });
    expect(radio("A-3 · Release notes")).toBeVisible();
    expect(
      screen.queryByRole("radio", { name: /Review slot|Review delivery/ }),
    ).not.toBeInTheDocument();
    fireEvent.change(search, { target: { value: "" } });
    fireEvent.click(screen.getByRole("checkbox", { name: "Show completed and canceled tasks" }));
    expect(radio("Closed work slot")).toBeVisible();
    expect(radio("A-4 · Closed review")).toBeVisible();
  });

  it("requires explicit selection for parallel work and distinguishes single, multiple, and no plan slots", async () => {
    mock.plans.mockReturnValue({
      data: [
        { id: "review-a", team_id: "a", task_id: review.id, title: "First review" },
        { id: "review-b", team_id: "a", task_id: review.id, title: null },
        { id: "release-plan", team_id: "a", task_id: release.id, title: "Release slot" },
      ],
    });
    const { submit, close } = show({ mode: "add_parallel" });
    const button = screen.getByRole("button", { name: "Work in parallel" });
    expect(button).toBeDisabled();
    expect(screen.queryByRole("radio", { name: "Without a task" })).not.toBeInTheDocument();
    expect(screen.queryByText("Start earlier")).not.toBeInTheDocument();
    const task = screen
      .getAllByRole("radio", { name: "A-2 · Review delivery" })
      .find((choice) => choice.getAttribute("value") === "task:review");
    if (!task) throw new Error("Missing task choice next to its untitled plan slot");
    fireEvent.click(task);
    const slot = screen.getByRole("combobox", { name: "Choose a plan slot" });
    expect(slot).toBeRequired();
    expect(within(slot).getByRole("option", { name: "Slot 2" })).toBeVisible();
    await press("Work in parallel");
    expect(submit).not.toHaveBeenCalled();
    fireEvent.change(slot, { target: { value: "review-b" } });
    await press("Work in parallel");
    expect(submit).toHaveBeenLastCalledWith({
      type: "add_parallel",
      task_id: "review",
      plan_id: "review-b",
    });
    fireEvent.change(slot, { target: { value: "without" } });
    await press("Work in parallel");
    expect(submit).toHaveBeenLastCalledWith({ type: "add_parallel", task_id: "review" });
    fireEvent.click(radio("A-3 · Release notes"));
    expect(screen.queryByRole("combobox", { name: "Choose a plan slot" })).not.toBeInTheDocument();
    await press("Work in parallel");
    expect(submit).toHaveBeenLastCalledWith({
      type: "add_parallel",
      task_id: "release",
      plan_id: "release-plan",
    });
    await press("Cancel");
    expect(close).toHaveBeenCalledOnce();
  });

  it("keeps a deep-linked slot selectable and confirms its closed task before submitting", async () => {
    const { submit } = show({
      mode: "switch",
      target: { planId: "past-slot", taskId: closed.id, title: "Earlier review" },
    });
    expect(radio("Earlier review")).toBeChecked();
    expect(radio("Earlier review").closest("label")?.querySelector("svg")).toBeVisible();
    expect(screen.queryByLabelText("Work title (optional)")).not.toBeInTheDocument();
    const confirm = screen.getByRole("checkbox", { name: "Track time on this closed task" });
    expect(confirm).toBeRequired();
    fireEvent.submit(confirm.closest("form")!);
    expect(submit).not.toHaveBeenCalled();
    await press("Switch task");
    expect(submit).not.toHaveBeenCalled();
    fireEvent.click(confirm);
    await press("Switch task");
    expect(submit).toHaveBeenCalledExactlyOnceWith({
      type: "switch",
      plan_id: "past-slot",
      allow_closed_task: true,
    });
    fireEvent.click(radio("Without a task"));
    expect(screen.queryByRole("radio", { name: "Earlier review" })).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Track time on this closed task")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Work title (optional)")).not.toBeInTheDocument();
    await press("Switch task");
    expect(submit).toHaveBeenLastCalledWith({ type: "switch" });
  });

  it("reuses a failed task creation ID, preserves the new task on a timer retry, and sends only eligible projects", async () => {
    mock.create.mockRejectedValueOnce(new Error("network unavailable"));
    mock.catalog.mockReturnValue({
      data: {
        teams: [
          { team_id: "b", project_id: "g" },
          { team_id: "a", project_id: "h" },
          { team_id: "b", project_id: "old" },
        ],
        projects: [
          { id: "g", name: "Garden care", status: "started" },
          { id: "h", name: "House care", status: "started" },
          { id: "old", name: "Canceled project", status: "canceled" },
        ],
      },
    });
    const { submit } = show();
    fireEvent.click(radio("Create a task"));
    expect(screen.getAllByRole("combobox", { name: "Team" })[1]).toHaveValue("b");
    const projects = screen.getByRole("combobox", { name: "Project" });
    expect(
      within(projects)
        .getAllByRole("option")
        .map((option) => option.textContent),
    ).toEqual(["No project", "Garden care"]);
    fireEvent.change(projects, { target: { value: "g" } });
    const title = screen.getByLabelText("Task title");
    fireEvent.change(title, { target: { value: "  " } });
    await press("Start timer");
    expect(mock.create).not.toHaveBeenCalled();
    fireEvent.change(title, { target: { value: "  Mulch beds  " } });
    await press("Start timer");
    expect(submit).not.toHaveBeenCalled();
    const first = mock.create.mock.calls[0][0];
    expect(first).toEqual({
      type: "create",
      teamId: "b",
      title: "Mulch beds",
      requestId: expect.any(String),
      fields: { project_id: "g" },
    });
    await press("Start timer");
    expect(mock.create).toHaveBeenLastCalledWith(first);
    expect(submit).toHaveBeenLastCalledWith({ type: "start", task_id: "created" });
    expect(title).toBeDisabled();
    await press("Start timer");
    expect(mock.create).toHaveBeenCalledTimes(2);
    expect(submit).toHaveBeenCalledTimes(2);
  });

  it("keeps pending inputs disabled and explains loading and task creation failures", () => {
    mock.plans.mockReturnValue({ isError: true });
    mock.createState.mockReturnValue({ isPending: true, isError: true });
    show({ pending: false });
    expect(radio("Without a task")).toBeDisabled();
    expect(screen.getByRole("button", { name: "Start timer" })).toBeDisabled();
    expect(screen.getByText("Could not load all tasks or plan slots.")).toBeVisible();
    expect(screen.getByText("Could not save the tracking change.")).toBeVisible();
  });
});

it("offers unassigned time without a spurious load failure while choices are pending", () => {
  mock.tasks.mockReturnValue({ isPending: true });
  mock.plans.mockReturnValue({ isPending: true });
  mock.catalog.mockReturnValue({ isPending: true });
  show();
  expect(screen.queryByRole("alert")).toBeNull();
  expect(screen.getAllByRole("radio")).toHaveLength(2);
  expect(radio("Without a task")).toBeChecked();
  expect(radio("Create a task")).not.toBeChecked();
  expect(screen.getByRole("button", { name: "Start timer" })).toBeEnabled();
});

it("keeps a missing task disabled and hides empty groups when no teams are available", () => {
  mock.tasks.mockReturnValue({ isError: true });
  mock.plans.mockReturnValue({});
  mock.catalog.mockReturnValue({});
  show({
    data: { ...data, settings: { ...data.settings, default_team_id: null }, links: [] },
    target: { taskId: "unavailable" },
  });
  expect(screen.getAllByRole("radio")).toHaveLength(1);
  expect(screen.queryAllByRole("heading")).toHaveLength(0);
  expect(screen.getByRole("alert")).toHaveTextContent("Could not load all tasks or plan slots.");
  expect(screen.getByRole("button", { name: "Start timer" })).toBeDisabled();
});

it("filters plans independently of task choices and checks closed work on the selected slot", async () => {
  mock.plans.mockReturnValue({
    data: [
      { id: "review", team_id: "a", task_id: review.id, title: null },
      { id: "elsewhere", team_id: "b", title: "Garden visit" },
      { id: "closed-plan", team_id: "a", task_id: closed.id, title: "Closed slot" },
    ],
  });
  const { submit } = show({ target: { planId: "closed-plan", taskId: closed.id } });
  expect(radio("Closed slot")).toBeChecked();
  expect(screen.getByRole("checkbox", { name: "Track time on this closed task" })).toBeRequired();
  fireEvent.click(radio("Garden visit"));
  expect(screen.queryByLabelText("Track time on this closed task")).toBeNull();
  expect(screen.queryByLabelText("Work title (optional)")).toBeNull();
  await press("Start timer");
  expect(submit).toHaveBeenCalledExactlyOnceWith({ type: "start", plan_id: "elsewhere" });
  fireEvent.change(screen.getByRole("combobox", { name: "Team" }), { target: { value: "a" } });
  expect(screen.queryByRole("radio", { name: "Garden visit" })).toBeNull();
  fireEvent.change(screen.getByRole("searchbox"), { target: { value: "DELIVERY" } });
  const results = screen.getAllByRole("radio", { name: "A-2 · Review delivery" });
  expect(results.map((input) => input.getAttribute("value"))).toEqual([
    "plan:review",
    "task:review",
  ]);
  expect(results[0].closest("label")?.querySelector("svg")).toBeVisible();
  expect(results[1].closest("label")?.querySelector("svg")).toBeNull();
  fireEvent.change(screen.getByRole("searchbox"), { target: { value: "no matches" } });
  expect(screen.queryAllByRole("heading")).toHaveLength(0);
});

it("starts a separate creation request after the failed title changes", async () => {
  mock.catalog.mockReturnValue({});
  mock.create.mockRejectedValueOnce(new Error("offline"));
  const { submit } = show();
  fireEvent.click(radio("Create a task"));
  const title = screen.getByLabelText("Task title");
  fireEvent.change(title, { target: { value: "Earlier" } });
  await press("Start timer");
  expect(submit).not.toHaveBeenCalled();
  fireEvent.change(title, { target: { value: "Replacement" } });
  await press("Start timer");
  const [first, second] = mock.create.mock.calls;
  expect(second[0].requestId).not.toBe(first[0].requestId);
  expect(second[0].title).toBe("Replacement");
  expect(submit).toHaveBeenCalledExactlyOnceWith({ type: "start", task_id: "created" });
});
