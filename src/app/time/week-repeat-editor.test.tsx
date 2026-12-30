import React from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { beforeEach, expect, it, vi } from "vitest";
import type { TimePlan } from "@/hooks/use-time-plans";
import type { TimeRecurrenceSeries } from "@/hooks/use-time-recurrences";
import type { TimeTask } from "@/hooks/use-time-tasks";
import type { TimeWorkspace } from "@/hooks/use-time-workspace";
import messages from "@/messages/en.json";
import { WeekRepeatEditor, type RepeatTarget } from "./week-repeat-editor";

const hooks = vi.hoisted(() => ({
  series: vi.fn(),
  write: vi.fn(),
  tasks: vi.fn(),
  catalog: vi.fn(),
}));
vi.mock("@/hooks/use-time-recurrences", () => ({
  useTimeRecurrenceSeries: hooks.series,
  useTimeRecurrenceMutation: () => ({ mutateAsync: hooks.write }),
  useTimeRecurrencePreview: () => {
    const [reset, setReset] = React.useState<boolean>();
    const mutate = React.useCallback(({ reset }: { reset: boolean }) => setReset(reset), []);
    return {
      mutate,
      data:
        reset === undefined
          ? undefined
          : { revision: 6, affected_count: reset ? 5 : 3, preserved_exceptions: reset ? 0 : 2 },
      variables: { reset },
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

function show(target: RepeatTarget, close = vi.fn()) {
  const tree = (workspace = data) => (
    <NextIntlClientProvider locale="en" timeZone="UTC" messages={messages}>
      <WeekRepeatEditor data={workspace} target={target} onClose={close} />
    </NextIntlClientProvider>
  );
  return { ...render(tree()), tree, close };
}

beforeEach(() => {
  hooks.series.mockReset().mockReturnValue({});
  hooks.write.mockReset().mockResolvedValue(undefined);
  hooks.tasks.mockReset().mockReturnValue({ data: { tasks: [], teams: [] } });
  hooks.catalog.mockReset().mockReturnValue({ data: { projects: [], directions: [] } });
});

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
  hooks.catalog.mockReturnValueOnce({ isError: true });
  show({ date: "2028-03-01" });
  expect(screen.getByRole("alert")).toHaveTextContent("Could not load recurrences.");
  expect(screen.queryByRole("textbox", { name: "Title" })).toBeNull();
});

it("inherits a task's minutes and priority without asking for a second team selection", async () => {
  hooks.tasks.mockReturnValue({
    data: { tasks: [], teams: [{ id: "team", estimate_unit: "minutes" }] },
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
      fields: expect.objectContaining({ title: "Water every morning" }),
    },
  });
  expect(close).toHaveBeenCalledOnce();
});
