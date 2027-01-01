import React from "react";
import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { Toaster } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import messages from "@/messages/en.json";
import { TimeTrackingError } from "@/hooks/use-time-tracking";
import type { TrackingEntry } from "@/hooks/use-time-tracking-entries";
import type { TimeWorkspace } from "@/hooks/use-time-workspace";
import {
  TrackingAddTimeButton,
  TrackingEntryDialog,
  type TrackingEntryTarget,
} from "./tracking-entry";
import { trackingDurationMinutes, trackingEntryRange } from "./tracking-entry-model";

const mock = vi.hoisted(() => ({
  mutate: vi.fn(),
  entries: vi.fn(),
  catalog: vi.fn(),
  tasks: vi.fn(),
  pending: vi.fn<() => boolean>(),
  timer: vi.fn(),
}));
vi.mock("@/hooks/use-time-tracking-entries", () => ({
  useTimeWorkEntries: mock.entries,
  useTimeWorkMutation: () => ({ mutateAsync: mock.mutate, isPending: mock.pending() }),
}));
vi.mock("@/hooks/use-time-catalog", () => ({
  useTimeCatalog: mock.catalog,
}));
vi.mock("@/hooks/use-time-tasks", () => ({ useTimeTasks: mock.tasks }));
vi.mock("./tracking-timer", () => ({ useTrackingTimer: mock.timer }));

const workspace = {
  workspace: { id: "w", time_zone: "UTC" },
  me: { id: "m", role: "owner", kind: "human" },
  links: [{ member_id: "m", team_id: "a" }],
  teams: [{ id: "a", key: "A", name: "Team" }],
  settings: { time_zone: null, show_time_tracking: true },
} as TimeWorkspace;

function frame(component: React.ReactNode) {
  return (
    <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
      {component}
      <Toaster />
    </NextIntlClientProvider>
  );
}

function open(
  target: TrackingEntryTarget = { kind: "create", date: "2026-01-02" },
  data = workspace,
) {
  const close = vi.fn();
  function Editor() {
    const [opened, setOpened] = React.useState(true);
    return opened ? (
      <TrackingEntryDialog
        data={data}
        target={target}
        onClose={() => {
          close();
          setOpened(false);
        }}
      />
    ) : null;
  }
  const entry = () => frame(<Editor />);
  const { rerender } = render(entry());
  return {
    close,
    refresh: () => rerender(entry()),
    user: userEvent.setup(),
    dialog: within(
      screen.getByRole("dialog", {
        name: target.kind === "edit" ? "Edit time record" : "Add time",
      }),
    ),
  };
}

beforeEach(() => {
  vi.setSystemTime(new Date("2026-01-04T14:30:00Z"));
  mock.entries.mockReset().mockReturnValue({ data: [] });
  mock.mutate.mockReset().mockResolvedValue({});
  mock.catalog.mockReset().mockReturnValue({ data: { projects: [], teams: [] } });
  mock.tasks.mockReset().mockReturnValue({ data: { tasks: [] } });
  mock.pending.mockReset().mockReturnValue(false);
  mock.timer.mockReset().mockReturnValue(undefined);
});

afterEach(() => vi.useRealTimers());

describe("Manual time entry", () => {
  it.each(["90", "1:30", "1h30m", "1ч 30мин"])("reads %s as 90 minutes", (duration) => {
    expect(trackingDurationMinutes(duration)).toBe(90);
  });

  it("uses elapsed time across a DST boundary", () => {
    expect(
      trackingEntryRange({
        date: "2026-03-08",
        start: "0130",
        end: "03:30",
        duration: "",
        mode: "end",
        zone: "America/New_York",
        now: Date.parse("2026-03-09T00:00:00Z"),
      }),
    ).toEqual({ start_at: "2026-03-08T06:30:00.000Z", end_at: "2026-03-08T07:30:00.000Z" });
  });

  it("saves an overnight record as one interval", async () => {
    const { user, close, dialog } = open();
    await user.clear(dialog.getByLabelText("Start"));
    await user.type(dialog.getByLabelText("Start"), "2230");
    await user.clear(dialog.getByLabelText("Duration"));
    await user.type(dialog.getByLabelText("Duration"), "25h");
    await user.click(dialog.getByRole("button", { name: "Save" }));
    expect(dialog.getByText(/Enter a valid start and a duration/)).toBeVisible();
    expect(mock.mutate).not.toHaveBeenCalled();
    await user.clear(dialog.getByLabelText("Duration"));
    await user.type(dialog.getByLabelText("Duration"), "2h");
    await user.click(dialog.getByRole("button", { name: "Save" }));
    expect(mock.mutate).toHaveBeenLastCalledWith({
      requestId: expect.any(String),
      fields: { start_at: "2026-01-02T22:30:00.000Z", end_at: "2026-01-03T00:30:00.000Z" },
    });
    expect(close).toHaveBeenCalledOnce();
  });

  it("names the conflicting record and shifts only on explicit selection", async () => {
    mock.mutate.mockRejectedValueOnce(new TimeTrackingError("23P01"));
    mock.entries.mockImplementation((workspaceId) => ({
      data: workspaceId
        ? [
            {
              id: "existing",
              task_title_snapshot: "Morning call",
              source: "manual",
              session: {},
              start_at: "2026-01-02T09:00:00Z",
              end_at: "2026-01-02T09:30:00Z",
            },
          ]
        : [],
    }));
    const { user, dialog } = open();
    await user.click(dialog.getByRole("button", { name: "Save" }));
    expect(await dialog.findByText(/Morning call/)).toBeVisible();
    expect(mock.mutate).toHaveBeenCalledOnce();
    await user.click(dialog.getByRole("button", { name: /Shift to.*09:30–10:30/ }));
    expect(mock.mutate).toHaveBeenLastCalledWith({
      requestId: expect.any(String),
      fields: { start_at: "2026-01-02T09:30:00.000Z", end_at: "2026-01-02T10:30:00.000Z" },
    });
  });
});

const existing = {
  id: "interval",
  revision: 3,
  session_id: "session",
  member_id: "m",
  start_at: "2026-01-02T09:00:04.000Z",
  end_at: "2026-01-02T10:00:44.000Z",
  tz: "UTC",
  source: "manual",
  task_title_snapshot: "Original task",
  session: {
    id: "session",
    revision: 9,
    title: "Work title",
    task_id: "original",
    finished_at: "2026-01-02T10:00:44.000Z",
    note: "Original note",
  },
} as TrackingEntry;

describe("Editing worked time", () => {
  it("displays loaded data and preserves original seconds when the displayed clocks are unchanged", async () => {
    mock.entries.mockReturnValue({ isPending: true });
    const { user, close, refresh, dialog } = open({ kind: "edit", intervalId: existing.id });
    expect(dialog.getByRole("status")).toHaveTextContent("Loading");
    expect(mock.entries).toHaveBeenLastCalledWith("w", { intervalId: existing.id, memberId: "m" });
    mock.entries.mockReturnValue({});
    refresh();
    expect(dialog.getByRole("alert")).toHaveTextContent("Could not load time records.");
    mock.entries.mockReturnValue({ data: [existing] });
    refresh();
    expect(dialog.getByLabelText("Start")).toHaveValue("09:00");
    expect(dialog.getByLabelText("End")).toHaveValue("10:00");
    await user.click(dialog.getByRole("button", { name: "Save" }));
    expect(mock.mutate).toHaveBeenLastCalledWith({
      id: "interval",
      revision: 3,
      action: {
        type: "edit_interval",
        start_at: "2026-01-02T09:00:04.000Z",
        end_at: "2026-01-02T10:00:44.000Z",
      },
    });
    expect(close).toHaveBeenCalledOnce();
  });

  it("edits session details with the session revision and clears the previous failure when changing tabs", async () => {
    mock.entries.mockReturnValue({ data: [existing] });
    mock.mutate.mockRejectedValueOnce(new TimeTrackingError("PT409"));
    const { user, dialog, close } = open({ kind: "edit", intervalId: existing.id });
    await user.click(dialog.getByRole("button", { name: "Enter a duration" }));
    await user.clear(dialog.getByLabelText("Duration"));
    await user.type(dialog.getByLabelText("Duration"), "50m");
    await user.click(dialog.getByRole("button", { name: "Save" }));
    expect(dialog.getByRole("alert")).toHaveTextContent("This record changed.");
    expect(lastMutation()).toEqual({
      id: "interval",
      revision: 3,
      action: {
        type: "edit_interval",
        start_at: "2026-01-02T09:00:00.000Z",
        end_at: "2026-01-02T09:50:00.000Z",
      },
    });
    expect(close).not.toHaveBeenCalled();
    await user.click(dialog.getByRole("button", { name: "Work details" }));
    expect(dialog.queryByRole("alert")).not.toBeInTheDocument();
    const task = dialog.getByRole("combobox", { name: "Task" });
    expect(task).toHaveDisplayValue("Original task");
    await user.selectOptions(task, "");
    await user.clear(dialog.getByLabelText("Work title (optional)"));
    await user.clear(dialog.getByLabelText("Note"));
    await user.type(dialog.getByLabelText("Note"), "  Prepare before dinner  ");
    await user.click(dialog.getByRole("button", { name: "Save" }));
    expect(mock.mutate).toHaveBeenLastCalledWith({
      id: "session",
      revision: 9,
      action: { type: "update_session", task_id: null, title: null, note: "Prepare before dinner" },
    });
    expect(close).toHaveBeenCalledOnce();
  });

  it("does not retime a running interval or offer to trash its unfinished session", async () => {
    mock.entries.mockReturnValue({
      data: [{ ...existing, end_at: null, session: { ...existing.session, finished_at: null } }],
    });
    const { user, dialog } = open({ kind: "edit", intervalId: existing.id });
    expect(dialog.getByRole("button", { name: "Save" })).toBeDisabled();
    await user.click(dialog.getByRole("button", { name: "Work details" }));
    expect(dialog.queryByRole("button", { name: "Move session to trash" })).not.toBeInTheDocument();
    expect(dialog.getByRole("button", { name: "Save" })).toBeEnabled();
  });

  it("can undo deletion of a finished session using its next revision", async () => {
    mock.entries.mockReturnValue({ data: [existing] });
    mock.mutate.mockResolvedValueOnce({}).mockRejectedValueOnce(new Error("network"));
    const { user, dialog, close } = open({ kind: "edit", intervalId: existing.id });
    await user.click(dialog.getByRole("button", { name: "Work details" }));
    await user.click(dialog.getByRole("button", { name: "Move session to trash" }));
    expect(close).toHaveBeenCalledOnce();
    expect(lastMutation()).toEqual({
      id: "session",
      revision: 9,
      action: { type: "trash_session" },
    });
    screen.getByRole("button", { name: "Undo" }).focus();
    await user.keyboard("{Enter}");
    expect(await screen.findByText("Could not save the tracking change.")).toBeVisible();
    expect(lastMutation()).toEqual({
      id: "session",
      revision: 10,
      action: { type: "restore_session" },
    });
  });
});

function lastMutation() {
  return mock.mutate.mock.lastCall?.[0];
}

describe("Creating worked time", () => {
  it("restores the appropriate default after switching between duration and end time", async () => {
    const { user, dialog, close } = open({ kind: "create" });
    const duration = dialog.getByLabelText("Duration");
    expect(duration).toHaveValue("1:00");
    fireEvent.change(duration, { target: { value: "35m" } });
    await user.click(dialog.getByRole("button", { name: "Enter an end time" }));
    expect(dialog.getByLabelText("Date")).toHaveValue("2026-01-04");
    expect(dialog.getByLabelText("Start")).toHaveValue("13:30");
    expect(dialog.getByLabelText("End")).toHaveValue("14:30");
    fireEvent.change(dialog.getByLabelText("End"), { target: { value: "14:20" } });
    await user.click(dialog.getByRole("button", { name: "Enter a duration" }));
    expect(dialog.getByLabelText("Duration")).toHaveValue("1:00");
    await user.click(dialog.getByRole("button", { name: "Enter an end time" }));
    expect(dialog.getByLabelText("End")).toHaveValue("14:30");
    await user.click(dialog.getByRole("button", { name: "Save" }));
    expect(mock.mutate).toHaveBeenCalledExactlyOnceWith({
      requestId: expect.any(String),
      fields: { start_at: "2026-01-04T13:30:00.000Z", end_at: "2026-01-04T14:30:00.000Z" },
    });
    expect(close).toHaveBeenCalledOnce();
  });

  it("offers only projects linked to the selected team and creates the task together with its interval", async () => {
    const data = {
      ...workspace,
      teams: [
        ...workspace.teams,
        { id: "b", name: "House", key: "B", archived_at: null, color_index: 1 },
      ],
      links: [...workspace.links, { member_id: "m", team_id: "b", team_role: "member" }],
    };
    mock.catalog.mockReturnValue({
      data: {
        teams: [
          { team_id: "b", project_id: "repairs" },
          { team_id: "b", project_id: "done" },
          { team_id: "b", project_id: "canceled" },
          { team_id: "b", project_id: "deleted" },
          { team_id: "a", project_id: "garden" },
        ],
        projects: [
          { id: "repairs", name: "Repairs", status: "active" },
          { id: "done", name: "Finished work", status: "completed" },
          { id: "canceled", name: "Canceled work", status: "canceled" },
          { id: "deleted", name: "Deleted work", status: "active", deleted_at: "2026-01-01" },
          { id: "garden", name: "Garden", status: "active" },
        ],
      },
    });
    const { user, dialog, close } = open(undefined, data);
    await user.selectOptions(dialog.getByRole("combobox", { name: "Task" }), "new");
    await user.selectOptions(dialog.getByRole("combobox", { name: "Team" }), "b");
    expect(dialog.queryByRole("option", { name: "Garden" })).not.toBeInTheDocument();
    expect(dialog.queryByRole("option", { name: "Finished work" })).not.toBeInTheDocument();
    expect(dialog.queryByRole("option", { name: "Canceled work" })).not.toBeInTheDocument();
    expect(dialog.queryByRole("option", { name: "Deleted work" })).not.toBeInTheDocument();
    await user.selectOptions(dialog.getByRole("combobox", { name: "Project" }), "repairs");
    await user.type(dialog.getByLabelText("Task title"), "  Fix door  ");
    await user.click(dialog.getByRole("button", { name: "Yesterday" }));
    expect(dialog.getByLabelText("Date")).toHaveValue("2026-01-03");
    await user.click(dialog.getByRole("button", { name: "Save" }));
    expect(lastMutation()).toEqual({
      requestId: expect.any(String),
      fields: {
        new_task: { team_id: "b", title: "Fix door", fields: { project_id: "repairs" } },
        start_at: "2026-01-03T09:00:00.000Z",
        end_at: "2026-01-03T10:00:00.000Z",
      },
    });
    expect(close).toHaveBeenCalledOnce();
  });

  it("keeps a plan slot only while its task stays selected and reuses a failed request's ID", async () => {
    mock.mutate
      .mockRejectedValueOnce(new Error("network"))
      .mockRejectedValueOnce(new Error("network"));
    mock.tasks.mockReturnValue({
      data: {
        tasks: [
          { id: "other", team_id: "a", number: 2, title: "Other work" },
          { id: "hidden", team_id: "other", title: "Hidden" },
        ],
      },
    });
    const { user, dialog, close } = open({
      kind: "create",
      taskId: "original",
      planId: "plan",
      title: "Planned work",
      date: "2026-01-02",
    });
    const task = dialog.getByRole("combobox", { name: "Task" });
    expect(task).toHaveDisplayValue("Planned work");
    expect(dialog.queryByRole("option", { name: /Hidden/ })).not.toBeInTheDocument();
    const save = dialog.getByRole("button", { name: "Save" });
    await user.click(save);
    expect(dialog.getByRole("alert")).toHaveTextContent("Could not save the tracking change.");
    const original = lastMutation();
    expect(original.fields).toEqual({
      task_id: "original",
      plan_id: "plan",
      start_at: "2026-01-02T09:00:00.000Z",
      end_at: "2026-01-02T10:00:00.000Z",
    });
    await user.click(save);
    expect(lastMutation()).toEqual(original);
    await user.selectOptions(task, "other");
    await user.type(dialog.getByLabelText("Note"), "  Replacement  ");
    await user.click(save);
    expect(lastMutation().requestId).not.toBe(original.requestId);
    expect(lastMutation().fields).toEqual({
      task_id: "other",
      note: "Replacement",
      start_at: "2026-01-02T09:00:00.000Z",
      end_at: "2026-01-02T10:00:00.000Z",
    });
    expect(close).toHaveBeenCalledOnce();
  });

  it.each([
    ["Work in parallel", "09:00", { parallel_with_interval_id: "interval" }],
    [/Trim to.*09:30–10:00/, "09:30", {}],
  ] as const)(
    "requires an explicit decision to use %s for an overlapping entry",
    async (choice, start, fields) => {
      mock.mutate.mockRejectedValueOnce(new TimeTrackingError("23P01"));
      mock.entries.mockImplementation((workspaceId) => ({
        data: workspaceId
          ? [{ ...existing, start_at: "2026-01-02T09:15:00Z", end_at: "2026-01-02T09:30:00Z" }]
          : [],
      }));
      const { user, dialog, close } = open();
      await user.click(dialog.getByRole("button", { name: "Save" }));
      expect(dialog.getByRole("alert")).toHaveTextContent("This interval overlaps recorded time.");
      expect(close).not.toHaveBeenCalled();
      await user.click(dialog.getByRole("button", { name: choice }));
      expect(lastMutation().fields).toEqual({
        ...fields,
        start_at: `2026-01-02T${start}:00.000Z`,
        end_at: "2026-01-02T10:00:00.000Z",
      });
      expect(close).toHaveBeenCalledOnce();
    },
  );

  it("does not offer add time to guests or agents and can close the standalone entry", async () => {
    const view = (data: TimeWorkspace) => frame(<TrackingAddTimeButton data={data} />);
    const { rerender } = render(view({ ...workspace, me: { ...workspace.me, role: "guest" } }));
    expect(screen.queryByRole("button", { name: "Add time" })).not.toBeInTheDocument();
    rerender(view({ ...workspace, me: { ...workspace.me, kind: "agent" } }));
    expect(screen.queryByRole("button", { name: "Add time" })).not.toBeInTheDocument();
    rerender(
      view({ ...workspace, settings: { ...workspace.settings, show_time_tracking: false } }),
    );
    expect(screen.queryByRole("button", { name: "Add time" })).not.toBeInTheDocument();
    rerender(view(workspace));
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Add time" }));
    const dialog = within(screen.getByRole("dialog", { name: "Add time" }));
    fireEvent.change(dialog.getByLabelText("Date"), { target: { value: "" } });
    expect(dialog.getByRole("button", { name: "Save" })).toBeDisabled();
    await user.click(dialog.getByRole("button", { name: "Today" }));
    expect(dialog.getByLabelText("Date")).toHaveValue("2026-01-04");
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
});

describe("Manual work entry defaults and details", () => {
  it("uses the workspace time zone, timer clock offset and explicit planned duration", async () => {
    mock.timer.mockReturnValue({ query: { data: { clockOffset: 3_600_000 } } });
    const data = {
      ...workspace,
      settings: { ...workspace.settings, time_zone: "America/New_York" },
    };
    const { user, dialog, close } = open(
      { kind: "create", durationMinutes: 45, title: "Meal prep" },
      data,
    );
    expect(dialog.getByText("America/New_York")).toBeVisible();
    expect(mock.entries).toHaveBeenLastCalledWith(undefined, {
      intervalId: undefined,
      memberId: "m",
    });
    expect(dialog.getByLabelText("Date")).toHaveValue("2026-01-04");
    expect(dialog.getByLabelText("Start")).toHaveValue("09:30");
    expect(dialog.getByLabelText("Duration")).toHaveValue("45");
    expect(dialog.getByLabelText("Work title (optional)")).toHaveValue("Meal prep");
    fireEvent.change(dialog.getByLabelText("Work title (optional)"), {
      target: { value: "  Meal prep  " },
    });
    fireEvent.change(dialog.getByLabelText("Note"), { target: { value: "  Put portions away  " } });
    await user.click(dialog.getByRole("button", { name: "Save" }));
    expect(lastMutation().fields).toEqual({
      title: "Meal prep",
      note: "Put portions away",
      start_at: "2026-01-04T14:30:00.000Z",
      end_at: "2026-01-04T15:15:00.000Z",
    });
    expect(close).toHaveBeenCalledOnce();
  });

  it("prefills a supplied start and disables both edit tabs while another save is pending", async () => {
    const { dialog, user, close } = open({
      kind: "create",
      date: "2026-01-02",
      startAt: "2026-01-02T11:24:00Z",
    });
    expect(dialog.getByLabelText("Start")).toHaveValue("11:24");
    await user.click(dialog.getByRole("button", { name: "Cancel" }));
    expect(close).toHaveBeenCalledOnce();
    mock.entries.mockReturnValue({ data: [existing] });
    mock.pending.mockReturnValue(true);
    const edit = open({ kind: "edit", intervalId: existing.id });
    expect(edit.dialog.getByRole("button", { name: "Save" })).toBeDisabled();
    await edit.user.click(edit.dialog.getByRole("button", { name: "Work details" }));
    expect(edit.dialog.getByRole("button", { name: "Save" })).toBeDisabled();
    expect(edit.dialog.getByRole("button", { name: "Move session to trash" })).toBeDisabled();
    expect(mock.mutate).not.toHaveBeenCalled();
  });

  it("does not preserve the old timestamp when the date changes but the displayed clocks match", async () => {
    mock.entries.mockReturnValue({ data: [existing] });
    const { user, dialog, close } = open({ kind: "edit", intervalId: existing.id });
    fireEvent.change(dialog.getByLabelText("Date"), { target: { value: "2026-01-03" } });
    expect(dialog.getByLabelText("Start")).toHaveValue("09:00");
    expect(dialog.getByLabelText("End")).toHaveValue("10:00");
    await user.click(dialog.getByRole("button", { name: "Save" }));
    expect(lastMutation()).toEqual({
      id: "interval",
      revision: 3,
      action: {
        type: "edit_interval",
        start_at: "2026-01-03T09:00:00.000Z",
        end_at: "2026-01-03T10:00:00.000Z",
      },
    });
    expect(close).toHaveBeenCalledOnce();
  });

  it("filters archived and unrelated tasks and teams, honors the default team, and validates new titles", async () => {
    const data = {
      ...workspace,
      settings: { ...workspace.settings, default_team_id: "b" },
      teams: [
        ...workspace.teams,
        { id: "b", name: "House", key: "B", archived_at: null, color_index: 1 },
        { id: "c", name: "Archived work", key: "C", archived_at: "2026-01-01", color_index: 2 },
        { id: "d", name: "Other household", key: "D", archived_at: null, color_index: 3 },
      ],
      links: [
        ...workspace.links,
        { member_id: "m", team_id: "b", team_role: "member" },
        { member_id: "m", team_id: "c", team_role: "member" },
        { member_id: "other", team_id: "d", team_role: "member" },
      ],
    };
    mock.tasks.mockReturnValue({
      data: {
        tasks: [
          { id: "house", team_id: "b", number: 7, title: "Visible work", archived_at: null },
          {
            id: "archived",
            team_id: "b",
            number: 8,
            title: "Archived task",
            archived_at: "2026-01-01",
          },
          {
            id: "hidden",
            team_id: "d",
            number: 9,
            title: "Another member's task",
            archived_at: null,
          },
        ],
      },
    });
    const { user, dialog, close } = open(undefined, data);
    const task = dialog.getByRole("combobox", { name: "Task" });
    expect(within(task).getByRole("option", { name: "B-7 · Visible work" })).toBeInTheDocument();
    expect(
      within(task).queryByRole("option", { name: /Archived task|Another member's task/ }),
    ).not.toBeInTheDocument();
    await user.selectOptions(task, "new");
    const teams = dialog.getByRole("combobox", { name: "Team" });
    expect(teams).toHaveValue("b");
    expect(
      within(teams).queryByRole("option", { name: /Archived work|Other household/ }),
    ).not.toBeInTheDocument();
    fireEvent.change(dialog.getByLabelText("Task title"), { target: { value: "  " } });
    const save = dialog.getByRole("button", { name: "Save" });
    await user.click(save);
    expect(dialog.getByRole("alert")).toHaveTextContent("Could not save the tracking change.");
    expect(mock.mutate).not.toHaveBeenCalled();
    fireEvent.change(dialog.getByLabelText("Task title"), { target: { value: "  New review  " } });
    await user.click(save);
    expect(lastMutation().fields).toEqual({
      new_task: { team_id: "b", title: "New review", fields: undefined },
      start_at: "2026-01-02T09:00:00.000Z",
      end_at: "2026-01-02T10:00:00.000Z",
    });
    expect(close).toHaveBeenCalledOnce();
  });
});

describe("Manual overlap recovery", () => {
  it("reports ongoing recorded work, ignores planned and touching records, and allows manual correction", async () => {
    mock.mutate.mockRejectedValueOnce(new TimeTrackingError("23P01"));
    mock.entries.mockImplementation((workspaceId) => ({
      data: workspaceId
        ? [
            {
              ...existing,
              id: "adjacent",
              task_title_snapshot: "Earlier finished work",
              start_at: "2026-01-04T13:00:00Z",
              end_at: "2026-01-04T13:30:00Z",
            },
            {
              ...existing,
              id: "planned",
              source: "from_plan",
              task_title_snapshot: "Planned work only",
              start_at: "2026-01-04T13:40:00Z",
              end_at: "2026-01-04T14:10:00Z",
            },
            {
              ...existing,
              id: "running",
              task_title_snapshot: null,
              session: { ...existing.session, title: "Still running" },
              start_at: "2026-01-04T14:10:00Z",
              end_at: null,
            },
          ]
        : [],
    }));
    const { user, dialog, close } = open({ kind: "create" });
    const save = dialog.getByRole("button", { name: "Save" });
    await user.click(save);
    expect(mock.entries).toHaveBeenLastCalledWith("w", {
      memberId: "m",
      from: "2026-01-03T13:30:00.000Z",
      to: "2026-01-04T14:30:00.000Z",
    });
    expect(dialog.getByText(/Still running.*14:10–14:30/)).toBeVisible();
    expect(dialog.queryByText(/Planned work only|Earlier finished work/)).not.toBeInTheDocument();
    expect(dialog.getByRole("button", { name: "Work in parallel" })).toBeEnabled();
    await user.click(dialog.getByRole("button", { name: "Change manually" }));
    expect(dialog.queryByRole("alert")).not.toBeInTheDocument();
    expect(mock.mutate).toHaveBeenCalledOnce();
    fireEvent.change(dialog.getByLabelText("Duration"), { target: { value: "30" } });
    await user.click(save);
    expect(lastMutation().fields).toEqual({
      start_at: "2026-01-04T13:30:00.000Z",
      end_at: "2026-01-04T14:00:00.000Z",
    });
    expect(close).toHaveBeenCalledOnce();
  });

  it("excludes the interval being edited and does not offer meaningless alternatives", async () => {
    mock.mutate.mockRejectedValueOnce(new TimeTrackingError("23P01"));
    mock.entries.mockReturnValue({ data: [existing] });
    const { user, dialog } = open({ kind: "edit", intervalId: existing.id });
    await user.click(dialog.getByRole("button", { name: "Save" }));
    expect(dialog.getByRole("alert")).toHaveTextContent("This interval overlaps recorded time.");
    expect(dialog.queryByText(/Original task.*09:00/)).not.toBeInTheDocument();
    expect(dialog.queryByRole("list")).not.toBeInTheDocument();
    expect(
      dialog.queryByRole("button", { name: /Shift to|Trim to|Work in parallel/ }),
    ).not.toBeInTheDocument();
    expect(dialog.getByRole("button", { name: "Change manually" })).toBeEnabled();
  });
});

describe("Time entry corrections", () => {
  it.each([
    ["Start", "09:05", "09:05", "10:00"],
    ["End", "09:55", "09:00", "09:55"],
  ])("replaces the precise timestamps when only %s changes", async (label, value, start, end) => {
    mock.entries.mockReturnValue({ data: [existing] });
    const { user, dialog } = open({ kind: "edit", intervalId: existing.id });
    await user.click(dialog.getByRole("button", { name: "Enter a duration" }));
    await user.click(dialog.getByRole("button", { name: "Enter an end time" }));
    fireEvent.change(dialog.getByLabelText(label), { target: { value } });
    await user.click(dialog.getByRole("button", { name: "Save" }));
    expect(lastMutation().action).toEqual({
      type: "edit_interval",
      start_at: `2026-01-02T${start}:00.000Z`,
      end_at: `2026-01-02T${end}:00.000Z`,
    });
  });

  it("only offers existing tasks in details, retaining a missing task until the selection changes", async () => {
    mock.entries.mockReturnValue({ data: [existing] });
    mock.tasks.mockReturnValue({
      data: { tasks: [{ id: "another", team_id: "a", number: 2, title: "Next" }] },
    });
    const { user, dialog } = open({ kind: "edit", intervalId: existing.id });
    const interval = dialog.getByRole("button", { name: "Interval", pressed: true });
    const details = dialog.getByRole("button", { name: "Work details", pressed: false });
    expect(interval).toHaveClass("bg-secondary");
    expect(details).not.toHaveClass("bg-secondary");
    await user.click(details);
    expect(details).toHaveAttribute("aria-pressed", "true");
    expect(interval).toHaveAttribute("aria-pressed", "false");
    expect(dialog.getByLabelText("Note")).toHaveValue("Original note");
    const title = dialog.getByLabelText("Work title (optional)");
    expect(title).toHaveValue("Work title");
    const select = dialog.getByRole("combobox", { name: "Task" });
    expect(select).toHaveDisplayValue("Original task");
    expect(within(select).getAllByRole("option")).toHaveLength(3);
    expect(within(select).queryByRole("option", { name: "Create a task" })).toBeNull();
    await user.selectOptions(select, "another");
    expect(within(select).getAllByRole("option")).toHaveLength(2);
    fireEvent.change(title, { target: { value: "  Renamed  " } });
    await user.click(dialog.getByRole("button", { name: "Save" }));
    expect(lastMutation().action).toEqual({
      type: "update_session",
      task_id: "another",
      title: "Renamed",
      note: "Original note",
    });
  });

  it("allows unassigned work while team and timer information is unavailable", async () => {
    mock.tasks.mockReturnValue({});
    mock.catalog.mockReturnValue({});
    mock.timer.mockReturnValue({ query: {} });
    const { dialog, user } = open({ kind: "create" }, { ...workspace, links: [] });
    expect(dialog.getAllByRole("option")).toHaveLength(1);
    expect(dialog.getByRole("option", { name: "Without a task" })).toBeVisible();
    await user.click(dialog.getByRole("button", { name: "Save" }));
    expect(lastMutation().fields).toEqual({
      start_at: "2026-01-04T13:30:00.000Z",
      end_at: "2026-01-04T14:30:00.000Z",
    });
  });

  it("keeps a planned task visible while loading and offers creation only once", async () => {
    const garden = { id: "garden", name: "Garden", status: "active" };
    mock.tasks.mockReturnValue({ data: {} });
    mock.catalog.mockReturnValue({ isPending: true });
    const { dialog, user, refresh } = open({
      kind: "create",
      taskId: "unloaded",
      title: "Planned work",
    });
    const select = dialog.getByRole("combobox", { name: "Task" });
    expect(select).toHaveDisplayValue("Planned work");
    await user.selectOptions(select, "new");
    expect(within(select).getAllByRole("option")).toHaveLength(2);
    const project = dialog.getByRole("combobox", { name: "Project" });
    expect(
      within(project)
        .getAllByRole("option")
        .map((option) => option.textContent),
    ).toEqual(["No project"]);
    mock.catalog.mockReturnValue({ data: { projects: [garden] } });
    refresh();
    expect(project).toHaveDisplayValue("No project");
    expect(within(project).queryByRole("option", { name: "Garden" })).toBeNull();
    mock.catalog.mockReturnValue({
      data: {
        teams: [{ team_id: "a", project_id: "garden" }],
        projects: [garden],
      },
    });
    refresh();
    expect(within(project).getByRole("option", { name: "Garden" })).toHaveValue("garden");
    await user.selectOptions(select, "");
    expect(within(select).getAllByRole("option")).toHaveLength(2);
    expect(select).toHaveDisplayValue("Without a task");
  });

  it.each([new TimeTrackingError("OTHER"), { code: "PT409" }])(
    "distinguishes a save failure from a version conflict (%#)",
    async (error) => {
      mock.mutate.mockRejectedValueOnce(error);
      const { dialog, user, close } = open();
      await user.click(dialog.getByRole("button", { name: "Save" }));
      expect(dialog.getByRole("alert")).toHaveTextContent("Could not save the tracking change.");
      expect(close).not.toHaveBeenCalled();
    },
  );

  it("excludes work starting exactly at the end and disallows parallel work for multiple conflicts", async () => {
    mock.mutate.mockRejectedValueOnce(new TimeTrackingError("23P01"));
    mock.entries.mockImplementation((workspaceId) => ({
      data: workspaceId
        ? [
            { ...existing, end_at: "2026-01-02T09:30:00Z" },
            {
              ...existing,
              id: "second",
              start_at: "2026-01-02T09:30:00Z",
              end_at: "2026-01-02T10:00:00Z",
            },
            {
              ...existing,
              id: "next",
              start_at: "2026-01-02T10:00:00Z",
              end_at: "2026-01-02T11:00:00Z",
            },
          ]
        : [],
    }));
    const { dialog, user } = open();
    await user.click(dialog.getByRole("button", { name: "Save" }));
    expect(dialog.getAllByRole("listitem").map((item) => item.textContent)).toEqual([
      "Original task · Jan 2 · 09:00–09:30",
      "Original task · Jan 2 · 09:30–10:00",
    ]);
    expect(dialog.queryByRole("button", { name: "Work in parallel" })).toBeNull();
  });

  it("never converts an interval edit to parallel work even with a single conflict", async () => {
    mock.mutate.mockRejectedValueOnce(new TimeTrackingError("23P01"));
    mock.entries.mockReturnValue({
      data: [existing, { ...existing, id: "second", task_title_snapshot: "Collision" }],
    });
    const { dialog, user } = open({ kind: "edit", intervalId: existing.id });
    await user.click(dialog.getByRole("button", { name: "Save" }));
    expect(dialog.getByRole("listitem")).toHaveTextContent("Collision");
    expect(dialog.queryByRole("button", { name: "Work in parallel" })).toBeNull();
  });
});
