import React from "react";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { Toaster } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TimeTask } from "@/hooks/use-time-tasks";
import { TimeTrackingError } from "@/hooks/use-time-tracking";
import type { TrackingEntry } from "@/hooks/use-time-tracking-entries";
import type { TimeWorkspace } from "@/hooks/use-time-workspace";
import messages from "@/messages/en.json";
import { TrackingRecordList, TrackingTaskPanel, TrackingTrash } from "./tracking-records";
import { TrackingTimerProvider } from "./tracking-timer";

const hooks = vi.hoisted(() => ({
  entries: vi.fn(),
  mutate: vi.fn(),
  timer: vi.fn(),
  snapshot: vi.fn(),
}));

vi.mock("@/hooks/use-time-tracking-entries", () => ({
  useTimeWorkEntries: hooks.entries,
  useTimeWorkMutation: () => ({ mutateAsync: hooks.mutate }),
}));
vi.mock("@/hooks/use-time-tracking", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/hooks/use-time-tracking")>()),
  useTimeTimer: hooks.snapshot,
  useTimeTimerCommand: () => ({ mutateAsync: hooks.timer }),
}));
vi.mock("@/hooks/use-time-tasks", () => ({
  useTimeTasks: () => ({ data: { tasks: [task] } }),
  useTimeTaskMutation: () => ({}),
}));
vi.mock("@/hooks/use-time-catalog", () => ({
  useTimeCatalog: () => ({ data: { projects: [], teams: [] } }),
}));
vi.mock("@/hooks/use-time-plans", () => ({ useTimePlans: () => ({ data: [] }) }));

const data = {
  workspace: { id: "family", time_zone: "UTC" },
  me: { id: "ana", role: "owner", kind: "human" },
  settings: { time_zone: null, show_time_tracking: true },
  teams: [{ id: "garden", key: "G", name: "Garden", archived_at: null }],
  links: [{ member_id: "ana", team_id: "garden" }],
} as TimeWorkspace;
const task = {
  id: "prune",
  number: 12,
  team_id: "garden",
  title: "Prune trees",
  estimate: 120,
  archived_at: null,
  updated_at: "2026-03-08T10:00:00Z",
} as TimeTask;
const startAt = "2026-03-08T09:00:00.000Z";
const endAt = "2026-03-08T10:00:00.000Z";
const now = Date.parse("2026-03-08T12:00:00Z");

function entry(
  fields: Partial<TrackingEntry>,
  session: Partial<TrackingEntry["session"]> = {},
): TrackingEntry {
  return {
    id: "interval",
    member_id: "ana",
    session_id: "session",
    start_at: startAt,
    end_at: endAt,
    tz: "UTC",
    revision: 3,
    source: "manual",
    parallel_group_id: null,
    is_time_approximate: false,
    needs_review: false,
    task_title_snapshot: task.title,
    session: {
      id: fields.session_id ?? "session",
      task_id: task.id,
      title: null,
      note: null,
      deleted_at: null,
      finished_at: endAt,
      revision: 8,
      ...session,
    },
    ...fields,
  } as TrackingEntry;
}

function view(component: React.ReactNode, timer = false) {
  function body(child: React.ReactNode) {
    return (
      <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
        {timer ? <TrackingTimerProvider data={data}>{child}</TrackingTimerProvider> : child}
        <Toaster />
      </NextIntlClientProvider>
    );
  }
  const { rerender } = render(body(component));
  return { user: userEvent.setup(), rerender: (child: React.ReactNode) => rerender(body(child)) };
}

async function action(user: ReturnType<typeof userEvent.setup>, name: string) {
  await user.click(screen.getByRole("button", { name: "Time record actions" }));
  await user.click(screen.getByRole("menuitem", { name }));
}

beforeEach(() => {
  vi.setSystemTime(now);
  hooks.entries.mockReset().mockReturnValue({ data: [] });
  hooks.mutate.mockReset().mockResolvedValue({});
  hooks.timer.mockReset().mockResolvedValue({});
  hooks.snapshot
    .mockReset()
    .mockReturnValue({ data: { clockOffset: 0, sessions: [], intervals: [] } });
});

afterEach(() => vi.useRealTimers());

describe("Time record list", () => {
  it("does not link separate sessions just because both lack a parallel group", () => {
    const entries = [entry({ id: "a", session_id: "one" }), entry({ id: "b", session_id: "two" })];
    view(<TrackingRecordList data={data} entries={entries} now={now} />);
    expect(screen.getAllByRole("listitem")).toHaveLength(2);
    expect(screen.queryByLabelText("Work in parallel")).not.toBeInTheDocument();
  });

  it("uses clipped durations, names running and approximate records, and links parallel sessions", () => {
    const ongoing = entry({ end_at: null, parallel_group_id: "shared", source: "timer" });
    const companion = entry(
      {
        id: "companion",
        member_id: "ben",
        session_id: "other",
        parallel_group_id: "shared",
        task_title_snapshot: null,
        needs_review: true,
      },
      { title: "Morning garden lap" },
    );
    const untimed = entry({
      id: "untimed",
      task_title_snapshot: null,
      is_time_approximate: true,
      source: "from_plan",
      parallel_group_id: "unique",
    });
    const live = entry({
      id: "live",
      task_title_snapshot: "Water beds",
      end_at: null,
      source: "timer",
    });
    const { rerender } = view(<TrackingRecordList data={data} entries={[]} />);
    expect(screen.getByText("No time records yet.")).toBeVisible();
    rerender(
      <TrackingRecordList
        data={data}
        entries={[ongoing, companion, untimed, live]}
        now={now}
        bounds={
          new Map([
            [ongoing.id, { from: Date.parse("2026-03-08T09:15:00Z"), to: Date.parse(endAt) }],
          ])
        }
      />,
    );
    const [clipped, peer, approximate, running] = screen
      .getAllByRole("listitem")
      .map((row) => within(row));
    expect(clipped.getByText(/09:15–10:00/)).toBeVisible();
    expect(clipped.getByTitle("2700 seconds")).toHaveTextContent("0:45");
    expect(clipped.getByLabelText("Work in parallel")).toBeVisible();
    expect(clipped.queryByRole("button")).not.toBeInTheDocument();
    expect(peer.getByText("Morning garden lap")).toBeVisible();
    expect(peer.getByText("Needs review")).toBeVisible();
    expect(peer.getByLabelText("Work in parallel")).toBeVisible();
    expect(peer.queryByRole("button")).not.toBeInTheDocument();
    expect(approximate.getByText("Without a task")).toBeVisible();
    expect(approximate.getByText(/Approximate time/)).toBeVisible();
    expect(approximate.queryByLabelText("Work in parallel")).not.toBeInTheDocument();
    expect(approximate.getByRole("button", { name: "Time record actions" })).toBeEnabled();
    expect(running.getByText(/09:00–Running/)).toBeVisible();
    expect(running.getByTitle("10800 seconds")).toHaveTextContent("3:00");
  });

  it("opens the selected entry for editing and acknowledges only a flagged interval", async () => {
    const reviewed = entry({ needs_review: true });
    hooks.entries.mockReturnValue({ data: [reviewed] });
    const { user } = view(<TrackingRecordList data={data} entries={[reviewed]} />);
    await action(user, "Edit time record");
    const dialog = within(screen.getByRole("dialog", { name: "Edit time record" }));
    expect(dialog.getByLabelText("Start")).toHaveValue("09:00");
    await user.click(dialog.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

    hooks.mutate.mockRejectedValueOnce(new TimeTrackingError("PT409"));
    await action(user, "Mark checked");
    expect(
      await screen.findByText("This record changed. Review the latest values and try again."),
    ).toBeVisible();
    expect(hooks.mutate).toHaveBeenLastCalledWith({
      id: "interval",
      revision: 3,
      action: { type: "acknowledge_interval" },
    });
  });

  it.each([
    [{ revision: 11 }, 11],
    [{ revision: "11" }, 4],
    [17, 4],
    [null, 4],
  ])(
    "moves the interval to trash and offers Undo using revision %j",
    async (response, revision) => {
      hooks.mutate.mockResolvedValueOnce(response).mockRejectedValueOnce(new Error("network"));
      const { user } = view(<TrackingRecordList data={data} entries={[entry({})]} />);
      await user.click(screen.getByRole("button", { name: "Time record actions" }));
      expect(screen.queryByRole("menuitem", { name: "Mark checked" })).not.toBeInTheDocument();
      await user.click(screen.getByRole("menuitem", { name: "Move record to trash" }));
      expect(await screen.findByText("Time record moved to trash")).toBeVisible();
      expect(hooks.mutate).toHaveBeenLastCalledWith({
        id: "interval",
        revision: 3,
        action: { type: "trash_interval" },
      });
      screen.getByRole("button", { name: "Undo" }).focus();
      await user.keyboard("{Enter}");
      expect(await screen.findByText("Could not save the tracking change.")).toBeVisible();
      expect(hooks.mutate).toHaveBeenLastCalledWith({
        id: "interval",
        revision,
        action: { type: "restore_interval" },
      });
    },
  );

  it("leaves Undo unavailable when trash fails", async () => {
    hooks.mutate.mockRejectedValueOnce(new TimeTrackingError("PT409"));
    const { user } = view(<TrackingRecordList data={data} entries={[entry({})]} />);
    await action(user, "Move record to trash");
    expect(
      await screen.findByText("This record changed. Review the latest values and try again."),
    ).toBeVisible();
    expect(screen.queryByRole("button", { name: "Undo" })).not.toBeInTheDocument();
  });
});

describe("Tracking for a task", () => {
  it("unions overlapping intervals for each member and compares minutes with recorded time", async () => {
    hooks.entries.mockImplementation((workspaceId, scope) => ({
      data:
        workspaceId && scope.taskId
          ? [
              entry({}),
              entry({
                id: "overlap",
                start_at: "2026-03-08T09:30:00Z",
                end_at: "2026-03-08T10:30:00Z",
              }),
              entry({ id: "peer", member_id: "ben" }),
            ]
          : [],
    }));
    const { user, rerender } = view(
      <TrackingTaskPanel data={data} task={task} estimateUnit="minutes" />,
      true,
    );
    expect(screen.getByText("Estimate 2:00 · Actual 2:30 · 125%")).toBeVisible();
    expect(screen.getAllByRole("listitem")).toHaveLength(3);
    expect(screen.getAllByText(/Mar 8 · Manual/)).toHaveLength(3);
    await user.click(screen.getByRole("button", { name: "Start timer" }));
    const dialog = within(screen.getByRole("dialog", { name: "Start timer" }));
    expect(dialog.getByRole("radio", { name: /Prune trees/ })).toBeChecked();
    await user.click(dialog.getByRole("button", { name: "Start timer" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(hooks.timer).toHaveBeenLastCalledWith({
      revision: 0,
      action: { type: "start", task_id: task.id },
    });

    await user.click(screen.getByRole("button", { name: "Add time" }));
    expect(
      within(screen.getByRole("dialog", { name: "Add time" })).getByRole("combobox", {
        name: "Task",
      }),
    ).toHaveValue(task.id);
    await user.keyboard("{Escape}");
    rerender(
      <TrackingTaskPanel
        data={data}
        task={{ ...task, archived_at: endAt }}
        estimateUnit="points"
      />,
    );
    expect(screen.getByText("2:30 recorded")).toBeVisible();
    expect(screen.queryByRole("button", { name: "Add time" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Start timer" })).not.toBeInTheDocument();
  });

  it("withholds the total while loading and shows an error instead of a zero total on failure", () => {
    hooks.entries.mockReturnValue({ isPending: true });
    const panel = <TrackingTaskPanel data={data} task={task} />;
    const { rerender } = view(panel);
    expect(screen.getByRole("heading", { name: "Recorded time" })).toBeVisible();
    expect(screen.queryByText("0:00 recorded")).not.toBeInTheDocument();
    hooks.entries.mockReturnValue({ isError: true });
    rerender(<TrackingTaskPanel data={data} task={task} />);
    expect(screen.getByRole("alert")).toHaveTextContent("Could not load time records.");
    hooks.entries.mockReturnValue({});
    rerender(<TrackingTaskPanel data={data} task={task} />);
    expect(screen.getByText("0:00 recorded")).toBeVisible();
    expect(screen.queryByText(messages.time.tracking.emptyRecords)).toBeNull();
    const hidden = { ...data, settings: { ...data.settings, show_time_tracking: false } };
    rerender(<TrackingTaskPanel data={hidden} task={task} />);
    expect(screen.queryByRole("heading", { name: "Recorded time" })).not.toBeInTheDocument();
    expect(hooks.entries).toHaveBeenLastCalledWith(undefined, { taskId: task.id });
  });
});

describe("Deleted time records", () => {
  it("uses the interval revision when restoring an isolated interval and deduplicates deleted sessions", async () => {
    hooks.entries.mockReturnValue({
      data: [
        entry({ task_title_snapshot: null }, { title: "A deleted interval" }),
        entry(
          { id: "a1", session_id: "deleted", task_title_snapshot: null },
          { deleted_at: endAt },
        ),
        entry(
          { id: "a2", session_id: "deleted", task_title_snapshot: "Duplicate" },
          { deleted_at: endAt },
        ),
      ],
    });
    const { user } = view(<TrackingTrash data={data} />);
    const [interval, session] = screen.getAllByRole("listitem").map((row) => within(row));
    expect(interval.getByText("A deleted interval")).toBeVisible();
    expect(session.getByText("Without a task")).toBeVisible();
    expect(screen.queryByText("Duplicate")).not.toBeInTheDocument();
    expect(interval.queryByRole("button", { name: "Delete permanently" })).not.toBeInTheDocument();
    await user.click(interval.getByRole("button", { name: "Restore" }));
    expect(await screen.findByText("Time record restored")).toBeVisible();
    expect(hooks.mutate).toHaveBeenLastCalledWith({
      id: "interval",
      revision: 3,
      action: { type: "restore_interval" },
    });
    await user.click(session.getByRole("button", { name: "Restore" }));
    expect(hooks.mutate).toHaveBeenLastCalledWith({
      id: "deleted",
      revision: 8,
      action: { type: "restore_session" },
    });
  });

  it("requires explicit confirmation to purge a session and preserves the dialog on failure", async () => {
    hooks.entries.mockReturnValue({ data: [entry({}, { deleted_at: endAt })] });
    hooks.mutate.mockRejectedValueOnce(new Error("unavailable"));
    const { user } = view(<TrackingTrash data={data} />);
    const purge = () => screen.getByRole("button", { name: "Delete permanently" });
    await user.click(purge());
    let dialog = within(screen.getByRole("dialog", { name: "Delete permanently" }));
    expect(
      dialog.getByText("Permanently delete this time session and its intervals?"),
    ).toBeVisible();
    expect(hooks.mutate).not.toHaveBeenCalled();
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    await user.click(purge());
    dialog = within(screen.getByRole("dialog", { name: "Delete permanently" }));
    await user.click(dialog.getByRole("button", { name: "Delete permanently" }));
    expect(await screen.findByText(messages.time.tracking.saveError)).toBeVisible();
    expect(dialog.getByRole("button", { name: "Delete permanently" })).toBeEnabled();
    await user.click(dialog.getByRole("button", { name: "Delete permanently" }));
    expect(await screen.findByText("Time record deleted")).toBeVisible();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(hooks.mutate).toHaveBeenLastCalledWith({
      id: "session",
      revision: 8,
      action: { type: "purge_session" },
    });
  });

  it("distinguishes loading, failure and an empty trash", () => {
    hooks.entries.mockReturnValue({ isPending: true });
    const { rerender } = view(<TrackingTrash data={data} />);
    expect(screen.getByRole("status")).toHaveTextContent("Loading");
    hooks.entries.mockReturnValue({ isError: true });
    rerender(<TrackingTrash data={data} />);
    expect(screen.getByRole("alert")).toHaveTextContent("Could not load time records.");
    hooks.entries.mockReturnValue({});
    rerender(<TrackingTrash data={data} />);
    expect(screen.getByText("No deleted time records.")).toBeVisible();
  });
});

it("keeps a running record running at the clipping boundary and does not mark one session as parallel", () => {
  const ongoing = entry({ end_at: null, parallel_group_id: "one-session", source: "timer" });
  const second = entry({
    id: "split",
    parallel_group_id: "one-session",
    start_at: endAt,
    end_at: startAt,
  });
  view(
    <TrackingRecordList
      data={data}
      entries={[ongoing, second]}
      now={now}
      bounds={new Map([[ongoing.id, { from: Date.parse(startAt), to: now }]])}
    />,
  );
  const [running, empty] = screen.getAllByRole("listitem").map((row) => within(row));
  expect(running.getByText(/09:00–Running/)).toBeVisible();
  expect(running.queryByLabelText("Work in parallel")).not.toBeInTheDocument();
  expect(empty.queryByLabelText("Work in parallel")).not.toBeInTheDocument();
  expect(empty.getByTitle("0 seconds")).toHaveTextContent("0:00");
});

it("omits work actions on archived tasks and uses actual time when estimates are not minutes", () => {
  hooks.entries.mockReturnValue({ data: [entry({})] });
  const archived = { ...task, archived_at: startAt };
  const page = view(<TrackingTaskPanel data={data} task={archived} estimateUnit="points" />, true);
  expect(screen.getByText("1:00 recorded")).toBeVisible();
  expect(screen.queryByRole("button", { name: "Start timer" })).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Add time" })).not.toBeInTheDocument();
  page.rerender(
    <TrackingTaskPanel
      data={{ ...data, settings: { ...data.settings, show_time_tracking: false } }}
      task={archived}
      estimateUnit="minutes"
    />,
  );
  expect(hooks.entries).toHaveBeenLastCalledWith(undefined, { taskId: task.id });
  expect(screen.queryByText("1:00 recorded")).not.toBeInTheDocument();
});

it("uses the timer's server clock only after it becomes available", () => {
  hooks.snapshot.mockReturnValue({});
  hooks.entries.mockReturnValue({ data: [entry({ end_at: null })] });
  const panel = () => <TrackingTaskPanel data={data} task={task} />;
  const { rerender } = view(panel(), true);
  expect(screen.getByText("3:00 recorded")).toBeVisible();
  hooks.snapshot.mockReturnValue({ data: { clockOffset: 300_000, sessions: [], intervals: [] } });
  rerender(panel());
  expect(screen.getByText("3:05 recorded")).toBeVisible();
});

it("keeps all individually trashed intervals from a single live session", () => {
  hooks.entries.mockReturnValue({
    data: [
      entry({ id: "one", task_title_snapshot: "First interval", deleted_at: endAt }),
      entry({ id: "two", task_title_snapshot: "Second interval", deleted_at: endAt }),
    ],
  });
  view(<TrackingTrash data={data} />);
  expect(hooks.entries).toHaveBeenLastCalledWith("family", { memberId: "ana", trash: true });
  expect(screen.getAllByRole("button", { name: "Restore" })).toHaveLength(2);
  expect(screen.getByText("First interval")).toBeVisible();
  expect(screen.getByText("Second interval")).toBeVisible();
});

it.each([new TimeTrackingError("OTHER"), { code: "PT409" }])(
  "reports a non-versioned delete failure without an undo action (%#)",
  async (error) => {
    hooks.mutate.mockRejectedValueOnce(error);
    const { user } = view(<TrackingRecordList data={data} entries={[entry({})]} />);
    await action(user, "Move record to trash");
    expect(await screen.findByText(messages.time.tracking.saveError)).toBeVisible();
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
  },
);
