import React from "react";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import messages from "@/messages/en.json";
import { TimeGoalError, type TimeGoalPeriod } from "@/hooks/use-time-goals";
import type { TimeWorkspace } from "@/hooks/use-time-workspace";
import { achievedInGoalWeek, goalReviewWeek, goalWeekRange } from "./week-goal-model";
import { WeekGoalDetail } from "./week-goal-detail";
import { WeekGoals } from "./week-goals";

const mock = vi.hoisted(() => ({
  usePeriods: vi.fn(),
  useCatalog: vi.fn(),
  useTasks: vi.fn(),
  usePreferences: vi.fn(),
  usePlanMutation: vi.fn(),
  useActions: vi.fn(),
  apply: vi.fn(),
  preview: vi.fn(),
  update: vi.fn(),
  create: vi.fn(),
  grouping: vi.fn(),
}));
vi.mock("@/hooks/use-time-goals", async (importOriginal) => ({
  TimeGoalError: (await importOriginal<typeof import("@/hooks/use-time-goals")>()).TimeGoalError,
  useTimeGoalPeriods: mock.usePeriods,
  useTimeGoalActions: mock.useActions,
}));
vi.mock("@/hooks/use-time-catalog", () => ({ useTimeCatalog: mock.useCatalog }));
vi.mock("@/hooks/use-time-tasks", () => ({ useTimeTasks: mock.useTasks }));
vi.mock("@/hooks/use-time-plans", () => ({
  useTimePlannerPreferences: mock.usePreferences,
  useTimePlanMutation: mock.usePlanMutation,
}));

const week = "2026-12-28";
const data = {
  workspace: { id: "w", time_zone: "UTC" },
  me: { id: "m", role: "owner", kind: "human" },
  links: [{ member_id: "m", team_id: "a" }],
  teams: [{ id: "a", archived_at: null }],
} as TimeWorkspace;
function makeGoal(fields: Partial<TimeGoalPeriod>): TimeGoalPeriod {
  return {
    id: "g1",
    project_id: "p1",
    week_start: week,
    title: "Ship release",
    success_criterion: "Web test passes",
    outcome_note: null,
    period_closed_at: null,
    completed_at: null,
    continued_from_goal_id: null,
    revision: 3,
    sort_order: 0,
    status: "in_progress",
    taskIds: ["t1"],
    completedTaskIds: [],
    workSeconds: 0,
    taskBindings: [],
    directionBindings: [],
    ...fields,
  };
}
const goals = [
  makeGoal({}),
  makeGoal({ id: "g2", project_id: "p2", title: "Plan training" }),
  makeGoal({
    id: "done",
    title: "Published notes",
    period_closed_at: "2026-12-30T12:00Z",
    status: "achieved",
  }),
];

function frame(component: React.ReactNode) {
  return (
    <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
      {component}
    </NextIntlClientProvider>
  );
}

function view(props?: Partial<React.ComponentProps<typeof WeekGoals>>) {
  return frame(<WeekGoals data={data} initialWeek={week} {...props} />);
}

function show() {
  render(view());
  return userEvent.setup();
}

const click = async (target: HTMLElement) => {
  await act(async () => {
    fireEvent.click(target);
  });
};

beforeEach(() => {
  mock.usePeriods.mockImplementation((workspaceId, scope) => ({
    data: workspaceId && scope.weekStart === week ? goals : [],
  }));
  mock.useCatalog.mockReturnValue({
    data: {
      projects: [
        { id: "p1", name: "Orbit", status: "started" },
        { id: "p2", name: "Fitness", status: "started" },
      ],
      teams: [
        { team_id: "a", project_id: "p1" },
        { team_id: "a", project_id: "p2" },
      ],
      directions: [],
    },
  });
  mock.useTasks.mockReturnValue({
    data: { tasks: [{ id: "t1", title: "Complete tests", project_id: "p1" }] },
  });
  mock.usePreferences.mockReturnValue({ data: { goals_grouping: "project" } });
  mock.grouping.mockReset();
  mock.create.mockReset();
  mock.update.mockReset().mockResolvedValue({});
  mock.usePlanMutation.mockReturnValue({ mutate: mock.grouping });
  mock.apply.mockReset().mockResolvedValue({ revision: 4, continuation_goal_id: "continued" });
  mock.preview.mockReset().mockResolvedValue({
    revision: 3,
    kind: "link",
    continuation_goal_id: "continued",
    continuation_revision: 7,
    next_week_start: "2027-01-04",
  });
  mock.useActions.mockReturnValue({
    createGoal: { mutate: mock.create },
    applyGoalAction: { mutateAsync: mock.apply },
    previewCarry: { mutateAsync: mock.preview },
    updateGoal: { mutateAsync: mock.update },
  });
});

afterEach(() => vi.useRealTimers());

describe("Weekly goals", () => {
  it("uses the workspace week boundary for summaries and concise cross-year ranges", () => {
    expect(goalWeekRange(week, "en")).toMatch(/2026.*2027/);
    expect(goalWeekRange(week, "en", false)).not.toMatch(/202[67]/);
    expect(achievedInGoalWeek("2027-01-03T14:59:59Z", week, "Asia/Tokyo")).toBe(true);
    expect(achievedInGoalWeek("2027-01-03T15:00:00Z", week, "Asia/Tokyo")).toBe(false);
    expect(goalReviewWeek("Asia/Tokyo", new Date("2027-01-03T23:00:00Z"))).toBe(week);
    expect(goalReviewWeek("Asia/Tokyo", new Date("2027-01-04T04:00:00Z"))).toBeUndefined();
  });

  it("reviews writable open goals across projects, even while the list is filtered", async () => {
    const user = show();
    await user.selectOptions(screen.getByLabelText("Filter by project"), "p2");
    expect(screen.queryByText("Ship release")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Week summary" }));
    const first = screen.getByRole("dialog", { name: "Ship release" });
    expect(within(first).getByText("Goal 1 of 2 · Orbit")).toBeVisible();
    await user.type(within(first).getByLabelText("Outcome note"), "Published");
    await user.click(within(first).getByRole("button", { name: "Achieve and close" }));
    expect(mock.apply).toHaveBeenLastCalledWith({
      goalId: "g1",
      revision: 3,
      action: "achieve_and_close",
      note: "Published",
    });
    const second = await screen.findByRole("dialog", { name: "Plan training" });
    await user.click(within(second).getByRole("button", { name: "Skip" }));
    expect(screen.getByText("Every available goal for this week has been reviewed.")).toBeVisible();
    expect(screen.queryByRole("button", { name: "Skip" })).toBeNull();
  });

  it("shows a carry preview and echoes its candidate revision on explicit confirmation", async () => {
    const user = show();
    await user.click(screen.getByRole("button", { name: /Ship release/ }));
    const details = screen.getByRole("dialog", { name: "Ship release" });
    await user.click(within(details).getByRole("button", { name: "Carry over" }));
    const preview = await within(details).findByRole("status");
    expect(preview).toHaveTextContent(/link it to “Ship release”/);
    expect(preview).toHaveTextContent("2027");
    expect(mock.preview).toHaveBeenCalledWith("g1");
    expect(mock.apply).not.toHaveBeenCalled();
    await user.click(await within(details).findByRole("button", { name: "Confirm carry over" }));
    expect(mock.apply).toHaveBeenLastCalledWith({
      goalId: "g1",
      revision: 3,
      action: "carry",
      note: undefined,
      continuationId: "continued",
      continuationRevision: 7,
    });
  });
});

describe("Weekly goal navigation and permissions", () => {
  it("uses the current week by default, navigates to adjacent weeks, and passes the selected week to trash", () => {
    vi.setSystemTime(new Date("2026-12-30T12:00:00Z"));
    const trash = vi.fn();
    render(view({ initialWeek: undefined, onOpenTrash: trash }));
    expect(mock.usePeriods).toHaveBeenCalledWith("w", { weekStart: "2026-12-28" });
    expect(mock.usePeriods).toHaveBeenCalledWith(undefined, { weekStart: undefined });
    expect(screen.queryByRole("button", { name: "Review this week’s goals" })).toBeNull();
    const thisWeek = screen.getByRole("button", { name: "This week", pressed: true });
    const nextWeek = screen.getByRole("button", { name: "Next week", pressed: false });
    expect(thisWeek).toHaveClass("bg-secondary");
    expect(nextWeek).not.toHaveClass("bg-secondary");
    const date = screen.getByTitle(/Dec 28, 2026.*Jan 3, 2027/);
    expect(date.parentElement).toHaveAttribute("aria-current", "date");
    expect(within(date).getByText("Dec 28 – Jan 3")).toBeVisible();
    expect(screen.getByText("1 of 3 goals achieved")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Previous week" }));
    expect(mock.usePeriods).toHaveBeenCalledWith("w", { weekStart: "2026-12-21" });
    expect(screen.getByText("No goals for this week.")).toBeVisible();
    fireEvent.click(screen.getByLabelText("Next week", { selector: "button[aria-label]" }));
    expect(screen.getByRole("button", { name: "This week", pressed: true })).toBeVisible();
    fireEvent.click(nextWeek);
    expect(mock.usePeriods).toHaveBeenCalledWith("w", { weekStart: "2027-01-04" });
    expect(screen.getByRole("button", { name: "Next week", pressed: true })).toHaveClass(
      "bg-secondary",
    );
    expect(thisWeek).not.toHaveClass("bg-secondary");
    expect(screen.getByTitle(/Jan 4.*10, 2027/).parentElement).not.toHaveAttribute("aria-current");
    fireEvent.click(screen.getByRole("button", { name: "Deleted weekly goals" }));
    expect(trash).toHaveBeenCalledWith("2027-01-04");
    fireEvent.click(screen.getByRole("button", { name: "This week", pressed: false }));
    expect(screen.getByRole("button", { name: "This week", pressed: true })).toBeVisible();
  });

  it("reuses the visible week for a Sunday evening review suggestion", () => {
    vi.setSystemTime(new Date("2027-01-03T19:00:00Z"));
    render(view({ initialWeek: undefined }));
    expect(mock.usePeriods).toHaveBeenCalledWith(undefined, { weekStart: week });
    fireEvent.click(screen.getByRole("button", { name: "Review this week’s goals" }));
    expect(screen.getByRole("dialog", { name: "Ship release" })).toBeVisible();
    expect(screen.getByText("Goal 1 of 2 · Orbit")).toBeVisible();
  });

  it("loads the suggested review from the previous week and navigates to it", () => {
    vi.setSystemTime(new Date("2027-01-04T08:00:00Z"));
    render(view({ initialWeek: undefined }));
    expect(mock.usePeriods).toHaveBeenCalledWith("w", { weekStart: "2027-01-04" });
    expect(mock.usePeriods).toHaveBeenCalledWith("w", { weekStart: week });
    fireEvent.click(screen.getByRole("button", { name: "Review this week’s goals" }));
    expect(screen.getByRole("dialog", { name: "Ship release" })).toBeVisible();
    expect(screen.getByText("Goal 1 of 2 · Orbit")).toBeVisible();
  });

  it("retains the week in an unavailable goal deep link", () => {
    render(view({ initialGoalId: "removed" }));
    const dialog = screen.getByRole("dialog", { name: "Weekly goals" });
    expect(dialog).toHaveAccessibleDescription(/^Dec 28, 2026.*Jan 3, 2027$/);
    expect(within(dialog).getByText("This goal is no longer available.")).toBeVisible();
    expect(within(dialog).queryByRole("button", { name: "Skip" })).toBeNull();
  });

  it("skips a goal removed during a week summary and continues with the remaining goals", () => {
    const page = render(view());
    fireEvent.click(screen.getByRole("button", { name: "Week summary" }));
    expect(screen.getByRole("dialog", { name: "Ship release" })).toBeVisible();
    mock.usePeriods.mockReturnValue({ data: goals.filter(({ id }) => id !== "g1") });
    page.rerender(view());
    const summary = within(screen.getByRole("dialog", { name: "Week summary" }));
    expect(summary.getByText("This goal is no longer available.")).toBeVisible();
    fireEvent.click(summary.getByRole("button", { name: "Skip" }));
    const next = within(screen.getByRole("dialog", { name: "Plan training" }));
    expect(next.getByText("Goal 2 of 2 · Fitness")).toBeVisible();
  });

  it("keeps a deep-linked goal readable for a guest and never offers creation or review", () => {
    render(
      view({
        data: { ...data, me: { ...data.me, role: "guest" } },
        initialProjectId: "p1",
        initialGoalId: "g1",
      }),
    );
    expect(screen.getByLabelText("Filter by project")).toHaveValue("p1");
    const detail = within(screen.getByRole("dialog", { name: "Ship release" }));
    expect(detail.getByText("Web test passes")).toBeVisible();
    expect(screen.getByRole("dialog", { name: "Ship release" })).toHaveAccessibleDescription(
      /Orbit · Dec 28, 2026.*Jan 3, 2027/,
    );
    expect(detail.queryByRole("button", { name: "Edit goal" })).not.toBeInTheDocument();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "New goal" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Week summary" })).not.toBeInTheDocument();
    expect(screen.queryByText("Plan training")).not.toBeInTheDocument();
  });

  it("shows linked tasks as the catalog loads and offers directions once available", () => {
    const catalog = mock.useCatalog();
    const tasks = mock.useTasks();
    mock.useCatalog.mockReturnValue({ isError: true });
    mock.useTasks.mockReturnValue({ isPending: true });
    const deepLink = view({ initialGoalId: "g1" });
    const page = render(deepLink);
    expect(screen.getByText("Task in the saved review")).toBeVisible();
    mock.useCatalog.mockReturnValue({
      data: {
        ...catalog.data,
        directions: [{ id: "direction", project_id: "p1", name: "Release verification" }],
      },
    });
    mock.useTasks.mockReturnValue(tasks);
    page.rerender(view({ initialGoalId: "g1" }));
    const linked = screen.getByRole("heading", { name: "Goal tasks" }).closest("section")!;
    expect(within(linked).getByText("Complete tests")).toBeVisible();
    fireEvent.click(screen.getByText("Choose tasks and directions"));
    expect(screen.getByRole("checkbox", { name: "Release verification" })).toBeEnabled();
  });

  it.each(["agent", "member"])("keeps goals read-only for an agent with role %s", (role) => {
    mock.usePreferences.mockReturnValue({ data: { goals_grouping: "manual" } });
    render(view({ data: { ...data, me: { ...data.me, kind: "agent", role } } }));
    const grouping = screen.getByRole("combobox", { name: "Goal grouping" });
    expect(grouping).toHaveValue("manual");
    expect(grouping).toBeDisabled();
    expect(screen.queryByRole("button", { name: "New goal" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Week summary" })).toBeNull();
  });

  it("retries both sources after loading failure and persists the requested grouping", () => {
    const retryGoals = vi.fn();
    const retryCatalog = vi.fn();
    const catalog = mock.useCatalog();
    mock.usePeriods.mockReturnValue({ isPending: true, refetch: retryGoals });
    const page = render(view());
    expect(screen.getByRole("button", { name: "Week summary" })).toBeDisabled();
    mock.useCatalog.mockReturnValue({ isPending: true, refetch: retryCatalog });
    mock.usePreferences.mockReturnValue({ isPending: true });
    page.rerender(view());
    expect(screen.getByRole("status")).toHaveTextContent("Loading");
    expect(screen.getByText("0 of 0 goals achieved")).toBeVisible();
    expect(
      within(screen.getByLabelText("Filter by project"))
        .getAllByRole("option")
        .map((option) => option.textContent),
    ).toEqual(["All projects"]);
    const grouping = screen.getByRole("combobox", { name: "Goal grouping" });
    expect(grouping).toHaveValue("project");
    expect(grouping).toBeDisabled();
    mock.usePeriods.mockReturnValue({ data: goals, refetch: retryGoals });
    mock.useCatalog.mockReturnValue({ ...catalog, isError: true, refetch: retryCatalog });
    page.rerender(view());
    expect(screen.getByRole("alert")).toHaveTextContent("Could not load weekly goals.");
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(retryGoals).toHaveBeenCalledOnce();
    expect(retryCatalog).toHaveBeenCalledOnce();

    mock.useCatalog.mockReturnValue(catalog);
    mock.usePreferences.mockReturnValue({ data: { goals_grouping: "project" } });
    mock.usePlanMutation.mockReturnValue({ mutate: mock.grouping, isPending: true });
    page.rerender(view());
    expect(grouping).toBeDisabled();
    mock.usePlanMutation.mockReturnValue({ mutate: mock.grouping, isError: true });
    page.rerender(view());
    expect(grouping).toBeEnabled();
    expect(screen.getByRole("alert")).toHaveTextContent("Could not save this goal change.");
    const orbit = screen.getByRole("heading", { name: "Orbit" }).closest("section")!;
    expect(
      within(orbit).getByRole("button", { name: /Published notes.*Closed period/ }),
    ).toBeVisible();
    expect(within(orbit).getByRole("button", { name: /Ship release/ })).not.toHaveTextContent(
      "Closed period",
    );
    expect(within(orbit).queryByRole("button", { name: /Plan training/ })).toBeNull();
    fireEvent.change(screen.getByLabelText("Filter by project"), { target: { value: "p2" } });
    expect(screen.queryByRole("heading", { name: "Orbit" })).toBeNull();
    expect(screen.getByText("0 of 1 goals achieved")).toBeVisible();
    fireEvent.change(screen.getByLabelText("Filter by project"), { target: { value: "" } });
    fireEvent.change(grouping, { target: { value: "manual" } });
    expect(mock.grouping).toHaveBeenCalledWith({
      type: "preferences",
      patch: { goals_grouping: "manual" },
    });
    mock.usePreferences.mockReturnValue({ data: { goals_grouping: "manual" } });
    mock.usePlanMutation.mockReturnValue({ mutate: mock.grouping });
    page.rerender(view());
    expect(grouping).toHaveValue("manual");
    expect(screen.queryByRole("heading", { level: 3 })).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(
      within(screen.getByRole("button", { name: /Ship release/ })).getByText("Orbit"),
    ).toBeVisible();
    fireEvent.change(grouping, { target: { value: "project" } });
    expect(mock.grouping).toHaveBeenLastCalledWith({
      type: "preferences",
      patch: { goals_grouping: "project" },
    });
  });

  it("creates a trimmed goal only in a writable active project and opens the returned goal", async () => {
    const catalog = mock.useCatalog();
    mock.useCatalog.mockReturnValue({
      data: {
        ...catalog.data,
        projects: [
          ...catalog.data.projects,
          { id: "canceled", name: "Canceled project", status: "canceled" },
          { id: "unjoined", name: "Unjoined project", status: "started" },
          { id: "archived", name: "Archived team's project", status: "started" },
          { id: "deleted", name: "Deleted project", status: "started", deleted_at: "2026-12-30" },
        ],
        teams: [
          ...catalog.data.teams,
          { team_id: "a", project_id: "canceled" },
          { team_id: "foreign", project_id: "unjoined" },
          { team_id: "old", project_id: "archived" },
          { team_id: "a", project_id: "deleted" },
        ],
      },
    });
    const goalsWithCreated = [...goals];
    mock.usePeriods.mockReturnValue({ data: goalsWithCreated });
    mock.create.mockImplementation((_newGoal, callbacks: { onSuccess: (id: string) => void }) => {
      goalsWithCreated.push(makeGoal({ id: "created", project_id: "p2", title: "Record the run" }));
      callbacks.onSuccess("created");
    });
    const workspace = {
      ...data,
      teams: [
        ...data.teams,
        { id: "foreign", archived_at: null },
        { id: "old", archived_at: "2026-12-30" },
      ] as TimeWorkspace["teams"],
      links: [
        ...data.links,
        { member_id: "someone-else", team_id: "foreign" },
        { member_id: "m", team_id: "old" },
      ] as TimeWorkspace["links"],
    };
    render(view({ data: workspace, initialProjectId: "p2" }));
    fireEvent.click(screen.getByRole("button", { name: "New goal" }));
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "New goal" }));
    const form = within(screen.getByRole("dialog", { name: "New goal" }));
    expect(form.getByRole("combobox", { name: "Project" })).toHaveValue("p2");
    expect(form.getAllByRole("option").map((option) => option.textContent)).toEqual([
      "Orbit",
      "Fitness",
    ]);
    fireEvent.change(form.getByLabelText("Goal title"), {
      target: { value: "  Record the run  " },
    });
    await click(form.getByRole("button", { name: "Save" }));
    expect(mock.create).toHaveBeenCalledWith(
      { title: "Record the run", projectId: "p2", weekStart: week },
      expect.objectContaining({ onSuccess: expect.any(Function) }),
    );
    expect(screen.getByRole("dialog", { name: "Record the run" })).toBeVisible();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("retains the form on failure and refuses to create without a valid title and project", () => {
    const catalog = mock.useCatalog();
    const actions = mock.useActions();
    const page = render(view());
    fireEvent.click(screen.getByRole("button", { name: "New goal" }));
    const dialog = within(screen.getByRole("dialog", { name: "New goal" }));
    const title = dialog.getByLabelText("Goal title");
    const form = title.closest("form")!;
    expect(dialog.getByRole("combobox", { name: "Project" })).toHaveValue("p1");
    expect(dialog.queryByRole("alert")).toBeNull();
    fireEvent.change(title, { target: { value: "   " } });
    fireEvent.submit(form);
    expect(mock.create).not.toHaveBeenCalled();
    fireEvent.change(title, { target: { value: "Finish training" } });
    mock.useActions.mockReturnValue({
      ...actions,
      createGoal: { mutate: mock.create, isError: true },
    });
    page.rerender(view());
    expect(dialog.getByRole("alert")).toHaveTextContent("Could not save this goal change.");
    expect(title).toHaveValue("Finish training");
    mock.useCatalog.mockReturnValue({ data: { ...catalog.data, teams: [] } });
    page.rerender(view());
    expect(dialog.queryByRole("option")).toBeNull();
    fireEvent.submit(form);
    expect(mock.create).not.toHaveBeenCalled();
  });
});

describe("Weekly goal detail actions", () => {
  function showDetail(props?: Partial<React.ComponentProps<typeof WeekGoalDetail>>) {
    const reviewed = vi.fn();
    const openPeriod = vi.fn();
    const component = (
      <WeekGoalDetail
        workspaceId="w"
        goal={makeGoal({})}
        tasks={[]}
        directions={[]}
        writable
        reviewing={false}
        onReviewed={reviewed}
        onOpenPeriod={openPeriod}
        {...props}
      />
    );
    return { reviewed, openPeriod, ...render(frame(component)) };
  }

  it("keeps snapshot titles fixed, clears blank fields, and restores the saved note after cancelling", async () => {
    showDetail({
      goal: makeGoal({
        period_closed_at: "2026-12-30",
        outcome_note: "Original outcome",
        taskIds: [],
        status: "achieved",
        completed_at: "2026-12-30",
      }),
    });
    expect(screen.getByText("Progress at closure")).toBeVisible();
    expect(screen.getByRole("heading", { name: "Success criterion" })).toBeVisible();
    expect(screen.getByText("Web test passes", { exact: true })).toBeVisible();
    expect(screen.getByText("No tasks")).toBeVisible();
    expect(screen.getByText("No tasks contribute to this goal.")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Edit goal" }));
    expect(screen.queryByLabelText("Goal title")).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Outcome note"), { target: { value: "Unsaved" } });
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    fireEvent.click(screen.getByRole("button", { name: "Edit goal" }));
    expect(screen.getByLabelText("Outcome note")).toHaveValue("Original outcome");
    fireEvent.change(screen.getByLabelText("Outcome note"), { target: { value: "  " } });
    fireEvent.change(screen.getByLabelText("Success criterion"), {
      target: { value: "Updated criterion " },
    });
    await click(screen.getByRole("button", { name: "Save" }));
    expect(mock.update).toHaveBeenCalledExactlyOnceWith({
      goalId: "g1",
      revision: 3,
      patch: { success_criterion: "Updated criterion", outcome_note: null },
    });
  });

  it("does not advance review after a stale carry and submits the preview revisions with the note", async () => {
    mock.preview.mockResolvedValue({
      revision: 8,
      kind: "existing",
      continuation_goal_id: "existing",
      continuation_revision: 10,
      next_week_start: "2027-01-04",
    });
    mock.apply.mockRejectedValueOnce(new TimeGoalError("PT409"));
    const { reviewed } = showDetail({ reviewing: true });
    fireEvent.change(screen.getByLabelText("Outcome note"), { target: { value: "Review note" } });
    await click(screen.getByRole("button", { name: "Carry over" }));
    expect(screen.getByRole("status")).toHaveTextContent("This goal already has a continuation");
    await click(screen.getByRole("button", { name: "Confirm carry over" }));
    expect(mock.apply).toHaveBeenCalledWith({
      goalId: "g1",
      revision: 8,
      action: "carry",
      note: "Review note",
      continuationId: "existing",
      continuationRevision: 10,
    });
    expect(screen.getByRole("alert")).toHaveTextContent("This goal changed.");
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    expect(reviewed).not.toHaveBeenCalled();
    await click(screen.getByRole("button", { name: "Close without carrying over" }));
    expect(mock.apply).toHaveBeenLastCalledWith({
      goalId: "g1",
      revision: 3,
      action: "close",
      note: "Review note",
    });
    expect(reviewed).toHaveBeenCalledOnce();
  });

  it("uses the saved predecessor and the server-returned continuation to navigate periods", async () => {
    mock.apply
      .mockResolvedValueOnce({ revision: 4, continuation_goal_id: "continued" })
      .mockResolvedValueOnce({ revision: 5, continuation_goal_id: null });
    function PeriodNavigation() {
      const [opened, setOpened] = React.useState("");
      return (
        <>
          <WeekGoalDetail
            workspaceId="w"
            goal={makeGoal({ continued_from_goal_id: "earlier" })}
            tasks={[]}
            directions={[]}
            writable
            reviewing={false}
            onReviewed={() => {}}
            onOpenPeriod={(goalId, date, project) => setOpened(`${goalId} · ${date} · ${project}`)}
          />
          <output aria-label="Opened goal period">{opened}</output>
        </>
      );
    }
    render(frame(<PeriodNavigation />));
    const opened = screen.getByLabelText("Opened goal period");
    fireEvent.click(screen.getByRole("button", { name: "Previous period" }));
    expect(opened).toHaveTextContent("earlier · 2026-12-21 · p1");
    await click(screen.getByRole("button", { name: "Carry over" }));
    await click(screen.getByRole("button", { name: "Confirm carry over" }));
    await click(screen.getByRole("button", { name: "Mark achieved" }));
    fireEvent.click(screen.getByRole("button", { name: "Open continuation" }));
    expect(opened).toHaveTextContent("continued · 2027-01-04 · p1");
  });

  it("keeps excluded tasks in the saved progress without offering to unbind them again", async () => {
    mock.apply.mockResolvedValue({ revision: 4, continuation_goal_id: null });
    const goal = makeGoal({
      period_closed_at: "2027-01-02T00:00:00Z",
      taskIds: ["explicit", "excluded", "automatic"],
      completedTaskIds: ["explicit", "excluded"],
      taskBindings: [
        { task_id: "explicit", mode: "include" },
        { task_id: "excluded", mode: "exclude" },
      ],
    });
    showDetail({
      goal,
      tasks: [
        { id: "explicit", title: "Explicit task" },
        { id: "excluded", title: "Excluded task" },
        { id: "automatic", title: "Automatically linked task" },
      ] as React.ComponentProps<typeof WeekGoalDetail>["tasks"],
    });
    expect(screen.getByRole("progressbar", { name: "2 of 3 tasks completed" })).toHaveValue(2);
    expect(screen.getByText("Excluded task")).toBeVisible();
    expect(
      screen.queryByRole("button", { name: "Unbind from this goal · Excluded task" }),
    ).not.toBeInTheDocument();
    const explicit = screen.getByRole("button", { name: "Unbind from this goal · Explicit task" });
    expect(
      screen.getByRole("button", { name: "Unbind from this goal · Automatically linked task" }),
    ).toBeEnabled();
    await click(explicit);
    expect(mock.apply).toHaveBeenCalledExactlyOnceWith({
      goalId: goal.id,
      revision: goal.revision,
      action: "exclude",
      taskIds: ["explicit"],
    });
    expect(screen.getByRole("progressbar", { name: "2 of 3 tasks completed" })).toHaveValue(2);
    expect(screen.queryByRole("button", { name: "Open continuation" })).not.toBeInTheDocument();
  });

  it("lets review skip a goal closed elsewhere without reopening its notes or closure actions", async () => {
    const { reviewed } = showDetail({
      reviewing: true,
      goal: makeGoal({
        period_closed_at: "2027-01-02T00:00:00Z",
        outcome_note: "Reviewed by a teammate",
        success_criterion: null,
      }),
    });
    expect(screen.getByText("Reviewed by a teammate", { exact: true })).toBeVisible();
    expect(screen.queryByRole("heading", { name: "Success criterion" })).not.toBeInTheDocument();
    expect(screen.queryByRole("textbox", { name: "Outcome note" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Achieve and close" })).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Close without carrying over" }),
    ).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Carry over" })).not.toBeInTheDocument();
    await click(screen.getByRole("button", { name: "Skip" }));
    expect(reviewed).toHaveBeenCalledOnce();
    expect(mock.apply).not.toHaveBeenCalled();
  });
});
