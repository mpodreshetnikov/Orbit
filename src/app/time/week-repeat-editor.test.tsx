import React from "react";
import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { TimePlan } from "@/hooks/use-time-plans";
import { TimeRecurrenceError, type TimeRecurrenceSeries } from "@/hooks/use-time-recurrences";
import type { TimeTask } from "@/hooks/use-time-tasks";
import type { TimeWorkspace } from "@/hooks/use-time-workspace";
import messages from "@/messages/en.json";
import { WeekRepeatEditor, type RepeatTarget } from "./week-repeat-editor";

type PreviewRequest = { seriesId: string; occurrenceDate: string; reset: boolean };

const hooks = vi.hoisted(() => ({
  series: vi.fn(),
  write: vi.fn(),
  preview: vi.fn(),
  previewState: vi.fn(),
  tasks: vi.fn(),
  catalog: vi.fn(),
}));
vi.mock("@/hooks/use-time-recurrences", async (original) => ({
  ...(await original<typeof import("@/hooks/use-time-recurrences")>()),
  useTimeRecurrenceSeries: hooks.series,
  useTimeRecurrenceMutation: () => ({ mutateAsync: hooks.write }),
  useTimeRecurrencePreview: () => {
    const [variables, setVariables] = React.useState<PreviewRequest>();
    const mutate = React.useCallback((request: PreviewRequest) => {
      if (!hooks.preview(request)) setVariables(request);
    }, []);
    return {
      mutate,
      data: variables && {
        revision: 6,
        affected_count: variables.reset ? 5 : 3,
        preserved_exceptions: variables.reset ? 0 : 2,
      },
      variables,
      isSuccess: Boolean(variables),
      ...hooks.previewState(),
    };
  },
}));
vi.mock("@/hooks/use-time-tasks", () => ({
  useTimeTasks: hooks.tasks,
}));
vi.mock("@/hooks/use-time-catalog", () => ({
  useTimeCatalog: hooks.catalog,
}));

const data = {
  workspace: { id: "family", time_zone: "UTC" },
  me: { id: "member" },
  settings: { time_zone: "UTC" },
  links: [{ team_id: "team", member_id: "member" }],
  teams: [{ id: "team" }],
} as TimeWorkspace;

function show(target: RepeatTarget, workspace = data) {
  const close = vi.fn();
  const tree = (current = workspace, next = target) => (
    <NextIntlClientProvider locale="en" timeZone="UTC" messages={messages}>
      <WeekRepeatEditor data={current} target={next} onClose={close} />
    </NextIntlClientProvider>
  );
  return { ...render(tree()), tree, close };
}

beforeEach(() => {
  hooks.series.mockReset().mockReturnValue({});
  hooks.write.mockReset().mockResolvedValue(undefined);
  hooks.preview.mockReset();
  hooks.previewState.mockReset();
  hooks.tasks.mockReset().mockReturnValue({ data: { tasks: [], teams: [] } });
  hooks.catalog.mockReset().mockReturnValue({ data: { projects: [], directions: [] } });
});
afterEach(() => vi.useRealTimers());

const taskSeries = {
  id: "series",
  title: "Check invoices",
  team_id: "team",
  kind: "task",
  time_mode: "date_only",
  time_zone: "UTC",
  preset: "weekly",
  frequency: "week",
  weekdays: [3],
  end_kind: "never",
  revision: 5,
  project_id: "project",
} satisfies Partial<TimeRecurrenceSeries>;

const openProject = { id: "project", name: "Original project", status: "started" };
const replacementProject = { id: "replacement", name: "Replacement project", status: "planned" };

const change = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label, { exact: true }), { target: { value } });
const button = (name: string) => screen.getByRole("button", { name });

it("requires an explicit new project when the selected project closes during review", async () => {
  hooks.series.mockReturnValue({ data: [taskSeries] });
  hooks.catalog.mockReturnValue({
    data: { projects: [openProject, replacementProject], directions: [] },
  });
  const { tree, rerender, close } = show({ seriesId: "series", date: "2028-03-01" });
  fireEvent.click(screen.getByRole("button", { name: "Review changes" }));
  expect(screen.getByRole("button", { name: "Save this and future" })).toBeVisible();
  hooks.catalog.mockReturnValue({
    data: {
      projects: [{ ...openProject, status: "completed" }, replacementProject],
      directions: [],
    },
  });
  rerender(tree());
  const project = screen.getByRole("combobox", { name: "Project" });
  expect(project).toHaveValue(openProject.id);
  expect(project).toHaveDisplayValue("Unavailable project");
  expect(screen.getByRole("combobox", { name: "Direction" })).toBeDisabled();
  expect(screen.getByRole("alert")).toHaveTextContent(messages.time.repeat.unavailablePlacement);
  const review = screen.getByRole("button", { name: "Review changes" });
  expect(review).toBeDisabled();
  fireEvent.submit(review.closest("form")!);
  expect(hooks.write).not.toHaveBeenCalled();
  fireEvent.change(project, { target: { value: replacementProject.id } });
  expect(screen.queryByRole("button", { name: "Save this and future" })).toBeNull();
  expect(review).toBeEnabled();
  fireEvent.click(review);
  fireEvent.click(screen.getByRole("button", { name: "Save this and future" }));
  await vi.waitFor(() => expect(close).toHaveBeenCalledOnce());
  expect(hooks.write.mock.lastCall?.[0]).toMatchObject({
    change: { fields: { project_id: replacementProject.id, direction_id: null } },
  });
});

it("keeps a direction with a closed ancestor visible until the user removes it", async () => {
  hooks.series.mockReturnValue({ data: [{ ...taskSeries, direction_id: "child" }] });
  hooks.catalog.mockReturnValue({
    data: {
      projects: [openProject],
      directions: [
        { id: "parent", parent_id: null, project_id: openProject.id, closed_at: "2028-02-29" },
        { id: "child", parent_id: "parent", project_id: openProject.id, name: "Nested bills" },
      ],
    },
  });
  const { close } = show({ seriesId: "series", date: "2028-03-01" });
  const direction = screen.getByRole("combobox", { name: "Direction" });
  expect(direction).toHaveValue("child");
  expect(direction).toHaveDisplayValue("Unavailable direction");
  const review = screen.getByRole("button", { name: "Review changes" });
  expect(review).toBeDisabled();
  fireEvent.change(direction, { target: { value: "" } });
  expect(review).toBeEnabled();
  fireEvent.click(review);
  fireEvent.click(screen.getByRole("button", { name: "Save this and future" }));
  await vi.waitFor(() => expect(close).toHaveBeenCalledOnce());
  expect(hooks.write.mock.lastCall?.[0]).toMatchObject({
    change: { fields: { project_id: openProject.id, direction_id: null } },
  });
});

it("keeps another team's recurrence tied to its saved team and estimate", () => {
  const workspace = {
    ...data,
    settings: { ...data.settings, default_team_id: "team" },
    teams: [...data.teams, { ...data.teams[0], id: "linked-team" }],
    links: [...data.links, { ...data.links[0], team_id: "linked-team" }],
  };
  hooks.series.mockReturnValue({
    data: [{ ...taskSeries, team_id: "linked-team", project_id: null, estimate_minutes: 50 }],
  });
  const { rerender, tree } = show({ seriesId: "series", date: "2028-03-01" }, workspace);
  expect(screen.getByLabelText("First occurrence")).toHaveAttribute("readonly");
  expect(screen.getByLabelText("Estimate in minutes")).toHaveValue(50);
  expect(button("Review changes")).toBeEnabled();
  rerender(tree({ ...workspace, links: [data.links[0]] }));
  expect(screen.getByRole("alert")).toHaveTextContent(
    messages.time.repeat.unavailableInheritedTeam,
  );
  expect(button("Review changes")).toBeDisabled();
  expect(screen.queryByRole("combobox", { name: "Team" })).not.toBeInTheDocument();
});

it("requires team access before a new recurrence can be created", () => {
  show({ date: "2028-03-01" }, { ...data, links: [] });
  const teamSelect = screen.getByRole("combobox", { name: "Team" });
  expect(teamSelect).toHaveValue("");
  expect(within(teamSelect).getAllByRole("option")).toHaveLength(1);
  expect(screen.getByRole("alert")).toHaveTextContent(messages.time.repeat.unavailablePlacement);
  change("Title", "Planning review");
  const create = button("Create recurrence");
  expect(create).toBeDisabled();
  fireEvent.submit(create.closest("form")!);
  expect(hooks.write).not.toHaveBeenCalled();
});

it("offers a way out when the inherited team is archived and cannot be changed here", () => {
  const plan = {
    id: "slot",
    team_id: "team",
    kind: "meeting",
    title: "Daily review",
    time_mode: "date_only",
  } as TimePlan;
  const { tree, rerender, close } = show({ plan, date: "2028-03-01" });
  const submit = screen.getByRole("button", { name: "Create recurrence" });
  expect(submit).toBeEnabled();
  rerender(tree({ ...data, teams: [{ ...data.teams[0], archived_at: "2028-02-29" }] }));
  expect(submit).toBeDisabled();
  expect(screen.queryByRole("combobox", { name: "Team" })).toBeNull();
  expect(screen.getByRole("alert")).toHaveTextContent(
    messages.time.repeat.unavailableInheritedTeam,
  );
  fireEvent.submit(submit.closest("form")!);
  expect(hooks.write).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  expect(close).toHaveBeenCalledOnce();
});

it("keeps the recurrence form hidden during loading and reports missing or failed data", () => {
  hooks.series.mockReturnValueOnce({ isPending: true }).mockReturnValueOnce({ isError: true });
  const { tree, rerender, unmount } = show({ seriesId: "missing-series", date: "2028-03-01" });
  expect(screen.getByRole("status")).toHaveTextContent("Loading");
  expect(screen.queryByRole("textbox", { name: "Title" })).toBeNull();
  rerender(tree());
  expect(screen.getByRole("alert")).toHaveTextContent("Could not load recurrences.");
  unmount();
  const tasks = hooks.tasks();
  hooks.tasks.mockReturnValue({ isPending: true });
  const editor = show({ date: "2028-03-01" });
  expect(screen.getByRole("status")).toHaveTextContent("Loading");
  expect(screen.queryByRole("textbox", { name: "Title" })).toBeNull();
  hooks.catalog.mockReturnValue({ isError: true });
  hooks.tasks.mockReturnValue(tasks);
  editor.rerender(editor.tree());
  expect(screen.getByRole("alert")).toHaveTextContent("Could not load recurrences.");
  expect(screen.queryByRole("textbox", { name: "Title" })).toBeNull();
});

it("inherits a task's minutes and priority without asking for a second team selection", async () => {
  hooks.tasks.mockReturnValue({
    data: {
      tasks: [],
      teams: [
        { id: "other", estimate_unit: "minutes" },
        { id: "team", estimate_unit: "minutes" },
      ],
    },
  });
  const task = {
    id: "task-1",
    team_id: "team",
    title: "Review invoices",
    estimate: 75,
    priority: 2,
  } as TimeTask;
  const { close } = show({ task, date: "2028-03-01" });
  expect(screen.getByRole("textbox", { name: "Title" })).toHaveValue("Review invoices");
  expect(screen.getByRole("spinbutton", { name: "Estimate in minutes" })).toHaveValue(75);
  expect(screen.queryByRole("combobox", { name: "Team" })).toBeNull();
  change("Time", "timed");
  expect(screen.getByRole("spinbutton", { name: "Duration in minutes" })).toHaveValue(75);
  change("Time", "date_only");
  fireEvent.click(screen.getByRole("button", { name: "Create recurrence" }));
  await vi.waitFor(() => expect(close).toHaveBeenCalledOnce());
  expect(hooks.write).toHaveBeenCalledWith({
    type: "create",
    requestId: expect.any(String),
    fields: expect.objectContaining({
      from_task_id: "task-1",
      team_id: "team",
      estimate_minutes: 75,
      task_priority: 2,
      title: "Review invoices",
      kind: "task",
    }),
  });
});

it("creates a weekly task recurrence with an available nested direction and a nonempty weekday selection", async () => {
  hooks.tasks.mockReturnValue({
    data: {
      tasks: [{ id: "other", team_id: "team", title: "Existing task", estimate: 45 }],
      teams: [],
    },
  });
  hooks.catalog.mockReturnValue({
    data: {
      projects: [openProject],
      directions: [
        { id: "parent", parent_id: null, project_id: openProject.id, name: "Finance" },
        { id: "child", parent_id: "parent", project_id: openProject.id, name: "Invoices" },
      ],
    },
  });
  const { close } = show({ date: "2028-03-01" });
  const title = screen.getByRole("textbox", { name: "Title" });
  expect(title).toHaveValue("");
  expect(screen.getByLabelText("First occurrence")).not.toHaveAttribute("readonly");
  const create = button("Create recurrence");
  change("Title", "   ");
  fireEvent.submit(create.closest("form")!);
  expect(hooks.write).not.toHaveBeenCalled();
  change("Title", "Review invoices");
  const direction = screen.getByRole("combobox", { name: "Direction" });
  expect(direction).toBeDisabled();
  change("Project", openProject.id);
  expect(direction).toBeEnabled();
  expect(within(direction).getByRole("option", { name: "Invoices" })).toBeEnabled();
  change("Direction", "child");
  expect(direction).toHaveValue("child");
  expect(screen.queryByLabelText("Monthly rule")).not.toBeInTheDocument();
  expect(button("Wednesday")).toHaveAttribute("aria-pressed", "true");
  fireEvent.click(button("Wednesday"));
  expect(button("Wednesday")).toHaveAttribute("aria-pressed", "true");
  fireEvent.click(button("Friday"));
  expect(button("Friday")).toHaveAttribute("aria-pressed", "true");
  fireEvent.click(button("Wednesday"));
  expect(button("Wednesday")).toHaveAttribute("aria-pressed", "false");
  fireEvent.click(button("Friday"));
  expect(button("Friday")).toHaveAttribute("aria-pressed", "true");
  change("Repeats", "daily");
  expect(screen.queryByRole("button", { name: "Friday" })).not.toBeInTheDocument();
  expect(screen.queryByLabelText("Monthly rule")).not.toBeInTheDocument();
  change("Repeats", "weekly");
  expect(button("Friday")).toHaveAttribute("aria-pressed", "true");
  fireEvent.click(create);
  await vi.waitFor(() => expect(close).toHaveBeenCalledOnce());
  expect(hooks.write).toHaveBeenCalledExactlyOnceWith({
    type: "create",
    requestId: expect.any(String),
    fields: expect.objectContaining({
      kind: "task",
      title: "Review invoices",
      team_id: "team",
      project_id: openProject.id,
      direction_id: "child",
      preset: "weekly",
      frequency: "week",
      weekdays: [5],
    }),
  });
});

it.each([
  { scope: "workspace fallback", workspaceZone: "America/New_York", memberZone: null },
  { scope: "member override", workspaceZone: "UTC", memberZone: "America/New_York" },
])("validates timed recurrence starts using the $scope", async ({ workspaceZone, memberZone }) => {
  const workspace = {
    ...data,
    workspace: { ...data.workspace, time_zone: workspaceZone },
    settings: { ...data.settings, time_zone: memberZone },
  };
  const { close } = show({ date: "2028-03-12" }, workspace);
  change("Title", "Planning review");
  change("Time", "timed");
  change("Start time", "02:30");
  fireEvent.click(button("Create recurrence"));
  expect(screen.getByRole("alert")).toHaveTextContent(messages.time.repeat.invalidTime);
  expect(hooks.write).not.toHaveBeenCalled();
  change("Time", "all_day");
  expect(screen.queryByLabelText("Start time")).not.toBeInTheDocument();
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  fireEvent.click(button("Create recurrence"));
  await vi.waitFor(() => expect(close).toHaveBeenCalledOnce());
  expect(hooks.write).toHaveBeenCalledExactlyOnceWith({
    type: "create",
    requestId: expect.any(String),
    fields: expect.objectContaining({
      anchor_date: "2028-03-12",
      time_mode: "all_day",
      start_time: null,
      duration_minutes: null,
      estimate_minutes: null,
    }),
  });
});

it.each([
  { estimate: 1440, unit: "minutes", slotEstimate: null, duration: 1440, inputEstimate: 1440 },
  { estimate: 1441, unit: "minutes", slotEstimate: null, duration: 30, inputEstimate: 1441 },
  { estimate: 45, unit: "points", slotEstimate: null, duration: 30, inputEstimate: null },
  { estimate: 75, unit: "minutes", slotEstimate: 25, duration: 75, inputEstimate: 25 },
])(
  "uses linked task estimates in $unit for a converted plan ($estimate)",
  ({ estimate, unit, slotEstimate, duration, inputEstimate }) => {
    const plan = {
      id: "slot",
      task_id: "target",
      team_id: "team",
      kind: "task",
      time_mode: "date_only",
      title: "Slot title",
      estimate_minutes: slotEstimate,
    } as TimePlan;
    hooks.tasks.mockReturnValue({
      data: {
        tasks: [
          { id: "other", team_id: "team", estimate: 15 },
          { id: "target", team_id: "team", estimate, project_id: "project", priority: 2 },
        ],
        teams: [
          { id: "other", estimate_unit: "minutes" },
          { id: "team", estimate_unit: unit },
        ],
      },
    });
    hooks.catalog.mockReturnValue({ data: { projects: [openProject], directions: [] } });
    show({ plan, date: "2028-03-01" });
    expect(screen.getByLabelText("Project")).toHaveValue("project");
    expect(screen.getByLabelText("Estimate in minutes")).toHaveValue(inputEstimate);
    change("Time", "timed");
    expect(screen.getByLabelText("Duration in minutes")).toHaveValue(duration);
  },
);

it("keeps a removed default team visible until a member selects a valid team and recurrence", async () => {
  const workspace = {
    ...data,
    settings: { ...data.settings, time_zone: null, default_team_id: "preferred" },
    teams: [
      { ...data.teams[0], name: "Home" },
      { ...data.teams[0], id: "preferred", name: "Preferred" },
      { ...data.teams[0], id: "other", name: "Someone else's team" },
    ],
    links: [
      ...data.links,
      { ...data.links[0], team_id: "preferred" },
      { ...data.links[0], team_id: "other", member_id: "other" },
    ],
  };
  hooks.catalog.mockReturnValue({
    data: {
      projects: [openProject],
      directions: [
        { id: "direction", parent_id: null, project_id: openProject.id, name: "Invoices" },
      ],
    },
  });
  const { close, rerender, tree } = show({ date: "2028-03-01" }, workspace);
  const teamSelect = screen.getByRole("combobox", { name: "Team" });
  expect(teamSelect).toHaveValue("preferred");
  expect(
    within(teamSelect)
      .getAllByRole("option")
      .map(({ textContent }) => textContent),
  ).toEqual(["Choose a team", "Home", "Preferred"]);
  expect(screen.queryByRole("alert")).toBeNull();
  expect(screen.queryByText(/^Repeats in /)).toBeNull();
  expect(screen.queryByLabelText("Unit")).toBeNull();
  expect(screen.queryByLabelText("Number of occurrences")).toBeNull();
  expect(button("Wednesday")).toHaveAttribute("aria-pressed", "true");
  fireEvent.submit(button("Create recurrence").closest("form")!);
  expect(hooks.write).not.toHaveBeenCalled();
  const updatedWorkspace = { ...workspace, links: [data.links[0]] };
  rerender(tree(updatedWorkspace));
  expect(teamSelect).toHaveValue("preferred");
  expect(within(teamSelect).getByRole("option", { name: "Unavailable team" })).toBeDisabled();
  expect(button("Create recurrence")).toBeDisabled();
  change("Team", "team");
  change("Title", "  Sort invoices  ");
  change("First occurrence", "2028-03-17");
  expect(button("Friday")).toHaveAttribute("aria-pressed", "true");
  change("Repeats", "weekdays");
  expect(screen.queryByRole("button", { name: "Friday" })).toBeNull();
  change("Repeats", "monthly");
  expect(screen.getByLabelText("Monthly rule")).toHaveDisplayValue("On day 17");
  expect(screen.queryByLabelText("Week of the month")).toBeNull();
  change("Project", openProject.id);
  change("Direction", "direction");
  expect(screen.getByRole("combobox", { name: "Direction" })).toHaveValue("direction");
  change("Estimate in minutes", "44");
  fireEvent.click(screen.getByText("Slot details"));
  change("Priority", "2");
  change("Place or link", "  Desk  ");
  hooks.catalog.mockReturnValue({
    data: {
      projects: [openProject],
      directions: [{ id: "other", parent_id: null, project_id: openProject.id, name: "Receipts" }],
    },
  });
  rerender(tree(updatedWorkspace));
  expect(screen.getByRole("combobox", { name: "Direction" })).toHaveDisplayValue(
    "Unavailable direction",
  );
  expect(button("Create recurrence")).toBeDisabled();
  change("Add", "meeting");
  expect(screen.queryByRole("combobox", { name: "Priority" })).toBeNull();
  expect(screen.queryByRole("combobox", { name: "Direction" })).not.toBeInTheDocument();
  expect(button("Create recurrence")).toBeEnabled();
  change("Time", "all_day");
  expect(screen.queryByLabelText("Estimate in minutes")).toBeNull();
  fireEvent.click(button("Create recurrence"));
  await vi.waitFor(() => expect(close).toHaveBeenCalledOnce());
  expect(hooks.write).toHaveBeenCalledWith({
    type: "create",
    requestId: expect.any(String),
    fields: expect.objectContaining({
      team_id: "team",
      title: "Sort invoices",
      anchor_date: "2028-03-17",
      project_id: null,
      direction_id: null,
      estimate_minutes: null,
      task_priority: 0,
      location: "Desk",
      preset: "monthly",
      monthly_pattern: "day_of_month",
      time_mode: "all_day",
    }),
  });
});

it("keeps a converted plan in its own time zone and blocks a nonexistent local start time", async () => {
  const date = "2028-03-12";
  const plan = {
    id: "slot-1",
    task_id: null,
    team_id: "team",
    kind: "meeting",
    plan_date: date,
    time_zone: "America/New_York",
    time_mode: "timed",
    starts_at: "2028-03-12T13:15:00Z",
    duration_minutes: 45,
    title: "Daily review",
    location: "Desk",
    notes: "Bring report",
    priority_override: 3,
  } as TimePlan;
  const { close } = show({ plan, date });
  expect(screen.getByText("Repeats in America/New_York.")).toBeVisible();
  expect(screen.getByLabelText("First occurrence")).toHaveAttribute("readonly");
  expect(screen.getByLabelText("Start time")).toHaveValue("09:15");
  expect(screen.getByRole("spinbutton", { name: "Duration in minutes" })).toHaveValue(45);
  fireEvent.change(screen.getByLabelText("Start time"), { target: { value: "02:30" } });
  fireEvent.click(screen.getByRole("button", { name: "Create recurrence" }));
  expect(screen.getByRole("alert")).toHaveTextContent(messages.time.repeat.invalidTime);
  expect(hooks.write).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText("Start time"), { target: { value: "03:30" } });
  fireEvent.click(screen.getByRole("button", { name: "Create recurrence" }));
  await vi.waitFor(() => expect(close).toHaveBeenCalledOnce());
  expect(hooks.write).toHaveBeenCalledWith({
    type: "create",
    requestId: expect.any(String),
    fields: expect.objectContaining({
      from_plan_id: "slot-1",
      team_id: "team",
      title: "Daily review",
      kind: "meeting",
      start_time: "03:30",
      duration_minutes: 45,
      priority_override: 3,
      location: "Desk",
      notes: "Bring report",
    }),
  });
});

it("previews an occurrence split, recalculates reset impact and saves with the preview revision", async () => {
  hooks.series.mockReturnValue({
    data: [
      {
        id: "series",
        title: "Water the garden",
        team_id: "team",
        kind: "meeting",
        time_mode: "date_only",
        time_zone: "UTC",
        preset: "daily",
        frequency: "day",
        weekdays: [],
        end_kind: "never",
        revision: 5,
      } satisfies Partial<TimeRecurrenceSeries>,
    ],
  });
  hooks.write.mockResolvedValue(undefined);
  const close = vi.fn();
  const user = userEvent.setup();
  render(
    <NextIntlClientProvider locale="en" timeZone="UTC" messages={messages}>
      <WeekRepeatEditor
        data={data}
        target={{ seriesId: "series", date: "2028-03-01" }}
        onClose={close}
      />
    </NextIntlClientProvider>,
  );
  const title = screen.getByRole("textbox", { name: "Title" });
  await user.clear(title);
  await user.type(title, "Water every morning");
  await user.click(screen.getByRole("button", { name: "Review changes" }));
  expect(await screen.findByText("2 manually changed occurrences will stay.")).toBeVisible();
  await user.click(button("Back"));
  expect(screen.getByRole("textbox", { name: "Title" })).toHaveValue("Water every morning");
  expect(close).not.toHaveBeenCalled();
  change("Repeats", "custom");
  change("Every", "2");
  await user.click(button("Review changes"));
  await user.click(
    screen.getByRole("checkbox", { name: "Reset manually changed occurrences too" }),
  );
  expect(await screen.findByText("5 occurrences will change.")).toBeVisible();
  await user.click(screen.getByRole("button", { name: "Save this and future" }));
  expect(hooks.write).toHaveBeenLastCalledWith({
    type: "apply",
    series: { id: "series", revision: 6 },
    change: {
      type: "split",
      occurrence_date: "2028-03-01",
      reset_exceptions: true,
      fields: expect.objectContaining({ title: "Water every morning", interval: 2 }),
    },
  });
  expect(hooks.write.mock.lastCall?.[0].change.fields).not.toHaveProperty("end_kind");
  expect(close).toHaveBeenCalledOnce();
});

it.each([
  {
    ending: { end_kind: "on", end_date: "2028-04-04" },
    changeEnd: ["End date", "2028-04-11"],
    expected: { end_kind: "on", end_date: "2028-04-11", end_count: null },
  },
  {
    ending: { end_kind: "after", end_count: 7 },
    changeEnd: ["Number of occurrences", "9"],
    expected: { end_kind: "after", end_date: null, end_count: 9 },
  },
  {
    ending: { end_kind: "after", end_count: 7 },
    changeEnd: ["Ends", "never"],
    expected: { end_kind: "never", end_date: null, end_count: null },
  },
])(
  "preserves the custom cadence while changing $changeEnd.0",
  async ({ ending, changeEnd, expected }) => {
    hooks.series.mockReturnValue({
      data: [
        {
          ...taskSeries,
          kind: "meeting",
          time_mode: "timed",
          time_zone: "America/New_York",
          start_time: "08:40:00",
          duration_minutes: 90,
          preset: "custom",
          frequency: "month",
          interval: 2,
          monthly_pattern: "weekday_ordinal",
          month_ordinal: 5,
          weekdays: [5],
          ...ending,
        },
      ],
    });
    const { close } = show({ seriesId: "series", date: "2028-03-01" });
    expect(screen.getByLabelText("Repeats")).toHaveValue("custom");
    expect(screen.getByLabelText("Unit")).toHaveValue("month");
    expect(screen.getByLabelText("Every")).toHaveValue(2);
    expect(screen.getByLabelText("Monthly rule")).toHaveValue("weekday_ordinal");
    expect(screen.getByLabelText("Week of the month")).toHaveValue("5");
    expect(screen.getByLabelText("Day of the week")).toHaveValue("5");
    expect(screen.getByLabelText("Start time")).toHaveValue("08:40");
    expect(screen.getByLabelText("Duration in minutes")).toHaveValue(90);
    expect(screen.getByLabelText("Ends")).toHaveValue(ending.end_kind);
    expect(screen.getByLabelText(changeEnd[0])).toHaveValue(
      changeEnd[0] === "Ends" ? ending.end_kind : (ending.end_date ?? ending.end_count),
    );
    change(changeEnd[0], changeEnd[1]);
    fireEvent.click(button("Review changes"));
    fireEvent.click(button("Save this and future"));
    await vi.waitFor(() => expect(close).toHaveBeenCalledOnce());
    expect(hooks.write.mock.lastCall?.[0].change.fields).toMatchObject({
      ...expected,
      frequency: "month",
      interval: 2,
      monthly_pattern: "weekday_ordinal",
      month_ordinal: 5,
      weekdays: [5],
      start_time: "08:40",
      duration_minutes: 90,
    });
  },
);

it.each([
  { action: "pause", label: "Pause recurrence", date: "2028-02-29", destructive: false },
  { action: "trash", label: "Move recurrence to trash", date: "2028-02-29", destructive: true },
  { action: "end", label: "End this and future", date: "2028-03-15", destructive: true },
] as const)(
  "previews $action against its applicable local date and preserves the preview revision",
  async ({ action, label, date, destructive }) => {
    vi.setSystemTime(new Date("2028-03-01T04:00:00Z"));
    hooks.series.mockReturnValue({ data: [{ ...taskSeries, time_zone: "America/New_York" }] });
    hooks.previewState.mockReturnValue({ isPending: true, isSuccess: false, data: undefined });
    const { close, rerender, tree } = show({ seriesId: "series", date: "2028-03-15", action });
    const save = button(label);
    expect(screen.getByText(messages.common.loading)).toBeVisible();
    expect(save).toBeDisabled();
    expect(save.classList.contains("bg-destructive")).toBe(destructive);
    expect(hooks.preview).toHaveBeenCalledWith({
      seriesId: "series",
      occurrenceDate: date,
      reset: false,
    });
    hooks.previewState.mockReturnValue({});
    rerender(tree());
    expect(screen.getByText("3 occurrences will change.")).toBeVisible();
    fireEvent.click(save);
    await vi.waitFor(() => expect(close).toHaveBeenCalledOnce());
    expect(hooks.write.mock.lastCall?.[0]).toEqual({
      type: "apply",
      series: { id: "series", revision: 6 },
      change:
        action === "end"
          ? { type: "end", occurrence_date: "2028-03-15", reset_exceptions: false }
          : { type: action },
    });
  },
);

it.each([
  { failure: new TimeRecurrenceError("PT409"), message: messages.time.repeat.stale },
  { failure: new TimeRecurrenceError("PT400"), message: messages.time.repeat.saveError },
  { failure: new Error("offline"), message: messages.time.repeat.saveError },
])("keeps failed recurrence writes recoverable ($message)", async ({ failure, message }) => {
  hooks.series.mockReturnValue({ data: [taskSeries] });
  hooks.write.mockRejectedValueOnce(failure);
  hooks.preview.mockImplementation(({ reset }) => reset);
  const { close, rerender, tree } = show({ seriesId: "series", date: "2028-03-01", action: "end" });
  const save = button("End this and future");
  fireEvent.click(save);
  expect(await screen.findByRole("alert")).toHaveTextContent(message);
  expect(close).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("checkbox", { name: "Reset manually changed occurrences too" }));
  expect(save).toBeDisabled();
  expect(screen.queryByRole("alert")).toBeNull();
  hooks.previewState.mockReturnValue({
    data: { revision: 7, affected_count: 5, preserved_exceptions: 0 },
    variables: { seriesId: "series", occurrenceDate: "2028-03-01", reset: true },
  });
  rerender(tree());
  expect(screen.getByText("5 occurrences will change.")).toBeVisible();
  fireEvent.click(button("Cancel"));
  expect(close).toHaveBeenCalledOnce();
});

it.each([
  { seriesId: "series", date: "2028-03-08" },
  { seriesId: "other", date: "2028-03-01" },
])("requires a fresh impact before ending $seriesId on $date", (next) => {
  hooks.series.mockImplementation((_workspace, _member, id: string) => ({
    data: [{ ...taskSeries, id }],
  }));
  hooks.preview.mockImplementation(
    ({ seriesId, occurrenceDate }: PreviewRequest) =>
      seriesId === next.seriesId && occurrenceDate === next.date,
  );
  const { rerender, tree } = show({ seriesId: "series", date: "2028-03-01", action: "end" });
  const end = button("End this and future");
  expect(end).toBeEnabled();
  rerender(tree(data, { ...next, action: "end" }));
  expect(end).toBeDisabled();
  expect(screen.queryByText("3 occurrences will change.")).toBeNull();
  fireEvent.click(end);
  expect(hooks.write).not.toHaveBeenCalled();
});
