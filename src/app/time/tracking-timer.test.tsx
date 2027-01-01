import React from "react";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import messages from "@/messages/en.json";
import { TimeTrackingError } from "@/hooks/use-time-tracking";
import type { TimeWorkspace } from "@/hooks/use-time-workspace";
import { trackingInstant, trackingUnionSeconds } from "./tracking-model";
import { TrackingTimerHeader, TrackingTimerProvider, useTrackingTimer } from "./tracking-timer";

const mock = vi.hoisted(() => ({
  timer: vi.fn(),
  command: vi.fn(),
  tasks: vi.fn(),
  pending: vi.fn<() => boolean>(),
  restore: vi.fn(),
  success: vi.fn(),
  error: vi.fn(),
}));
vi.mock("@/hooks/use-time-tracking", async (importOriginal) => {
  const { TimeTrackingError } = await importOriginal<typeof import("@/hooks/use-time-tracking")>();
  return {
    TimeTrackingError,
    useTimeTimer: mock.timer,
    useTimeTimerCommand: () => ({ mutateAsync: mock.command, isPending: mock.pending() }),
  };
});
vi.mock("sonner", () => ({ toast: { success: mock.success, error: mock.error } }));
vi.mock("@/hooks/use-time-catalog", () => ({
  useTimeCatalog: () => ({ data: { projects: [], teams: [] } }),
}));
vi.mock("@/hooks/use-time-tracking-entries", () => ({
  useTimeWorkMutation: () => ({ mutateAsync: mock.restore }),
}));
vi.mock("@/hooks/use-time-plans", () => ({
  useTimePlans: () => ({
    data: [{ id: "p", title: "Morning review", team_id: "a", task_id: null }],
  }),
}));
vi.mock("@/hooks/use-time-tasks", () => ({
  useTimeTasks: mock.tasks,
  useTimeTaskMutation: () => ({}),
}));

const workspace = {
  workspace: { id: "w", time_zone: "UTC" },
  me: { id: "m", role: "owner", kind: "human" },
  links: [{ member_id: "m", team_id: "a" }],
  teams: [{ id: "a", key: "A", name: "Team" }],
  settings: { time_zone: null, show_time_tracking: true },
} as TimeWorkspace;
const stopped = { state: null, sessions: [], intervals: [], clockOffset: 0 };
const running = {
  ...stopped,
  state: { status: "running", revision: 6, primary_session_id: "s" },
  sessions: [{ id: "s", title: "Review", task_id: "t", finished_at: null }],
  intervals: [
    {
      session_id: "s",
      start_at: "2026-01-02T09:00:00Z",
      end_at: null,
      task_identifier_snapshot: "A-1",
    },
  ],
};
function ParticipantEditButton({ sessionId }: { sessionId?: string }) {
  const timer = useTrackingTimer();
  return (
    <button
      type="button"
      onClick={() => timer?.open({ kind: "moment", action: "edit_start", sessionId })}
    >
      Edit participant
    </button>
  );
}

function timerTree({
  tracking = true,
  keyboard = true,
  data = workspace,
  children,
}: {
  tracking?: boolean;
  keyboard?: boolean | null;
  data?: TimeWorkspace;
  children?: React.ReactNode;
} = {}) {
  return (
    <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
      <TrackingTimerProvider
        data={{ ...data, settings: { ...data.settings, show_time_tracking: tracking } }}
        keyboardEnabled={keyboard ?? undefined}
      >
        <TrackingTimerHeader />
        {children}
      </TrackingTimerProvider>
    </NextIntlClientProvider>
  );
}

function show(options?: Parameters<typeof timerTree>[0]) {
  render(timerTree(options));
  return userEvent.setup();
}

beforeEach(() => {
  mock.timer.mockReturnValue({ data: stopped });
  mock.command.mockReset().mockResolvedValue(stopped);
  mock.tasks.mockReturnValue({ data: { tasks: [] } });
  mock.pending.mockReturnValue(false);
  mock.restore.mockReset().mockResolvedValue(undefined);
  mock.success.mockClear();
  mock.error.mockClear();
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("Work timer", () => {
  it("never edits a different participant when the target is missing", async () => {
    vi.spyOn(Date, "now").mockReturnValue(Date.parse("2026-01-02T10:00:00Z"));
    mock.timer.mockReturnValue({ data: running });
    show({ children: <ParticipantEditButton /> });
    fireEvent.click(screen.getByRole("button", { name: "Edit participant" }));
    const dialog = within(screen.getByRole("dialog", { name: "Edit start time" }));
    expect(dialog.getByLabelText("Date and time")).toHaveValue("2026-01-02T10:00");
    await act(async () => fireEvent.click(dialog.getByRole("button", { name: "Save" })));
    expect(screen.getByRole("dialog", { name: "Edit start time" })).toBeVisible();
    expect(mock.command).not.toHaveBeenCalled();
  });

  it("uses the chosen slot and an explicit backdated start", async () => {
    const user = show();
    fireEvent.keyDown(document.body, { key: " ", code: "Space" });
    const dialog = screen.getByRole("dialog", { name: "Start timer" });
    await user.click(within(dialog).getByRole("radio", { name: "Morning review" }));
    await user.click(within(dialog).getByText("Start earlier"));
    await user.type(within(dialog).getByLabelText("Minutes ago"), "12");
    expect(within(dialog).getByRole("radio", { name: "Morning review" })).toBeChecked();
    expect(within(dialog).getByLabelText("Minutes ago")).toHaveValue(12);
    await user.click(within(dialog).getByRole("button", { name: "Start timer" }));
    expect(mock.command).toHaveBeenLastCalledWith({
      revision: 0,
      action: { type: "start", plan_id: "p", started_ago: 12 },
    });
  });

  it("requires explicit confirmation to track a closed task", async () => {
    mock.tasks.mockReturnValue({
      data: {
        tasks: [
          {
            id: "closed",
            number: 2,
            team_id: "a",
            title: "Completed review",
            updated_at: "2026-01-02T09:00:00Z",
            completed_at: "2026-01-02T09:00:00Z",
          },
        ],
      },
    });
    const user = show();
    await user.click(screen.getByRole("button", { name: "Start timer" }));
    const dialog = within(screen.getByRole("dialog", { name: "Start timer" }));
    await user.click(dialog.getByRole("checkbox", { name: "Show completed and canceled tasks" }));
    await user.click(dialog.getByRole("radio", { name: /Completed review/ }));
    const confirm = dialog.getByRole("checkbox", { name: "Track time on this closed task" });
    expect(confirm).toBeRequired();
    expect(confirm).not.toBeChecked();
    await user.click(dialog.getByRole("button", { name: "Start timer" }));
    expect(mock.command).not.toHaveBeenCalled();
    await user.click(confirm);
    expect(confirm).toBeChecked();
    await user.click(dialog.getByRole("button", { name: "Start timer" }));
    expect(mock.command).toHaveBeenLastCalledWith({
      revision: 0,
      action: { type: "start", task_id: "closed", allow_closed_task: true },
    });
  });

  it("prefills and edits the chosen parallel participant's running interval", async () => {
    mock.timer.mockReturnValue({
      data: {
        ...running,
        sessions: [
          ...running.sessions,
          { id: "other", title: "Parallel review", finished_at: null },
        ],
        intervals: [
          ...running.intervals,
          { session_id: "other", start_at: "2026-01-02T07:00:00Z", end_at: "2026-01-02T07:30:00Z" },
          {
            session_id: "other",
            start_at: "2026-01-02T08:00:00Z",
            end_at: null,
            deleted_at: "2026-01-02T08:10:00Z",
          },
          { session_id: "other", start_at: "2026-01-02T10:00:00Z", end_at: null },
        ],
      },
    });
    const user = show({ children: <ParticipantEditButton sessionId="other" /> });
    expect(screen.getByRole("button", { name: "Finish A-1" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Finish Parallel review" })).toBeEnabled();
    await user.click(screen.getByRole("button", { name: "Edit participant" }));
    const dialog = within(screen.getByRole("dialog", { name: "Edit start time" }));
    const moment = dialog.getByLabelText("Date and time");
    expect(dialog.queryByRole("button", { name: "Keep the time" })).not.toBeInTheDocument();
    expect(moment).toHaveValue("2026-01-02T10:00");
    fireEvent.change(moment, { target: { value: "2026-01-02T10:05" } });
    await user.click(dialog.getByRole("button", { name: "Save" }));
    expect(mock.command).toHaveBeenLastCalledWith({
      revision: 6,
      action: { type: "edit_start", session_id: "other", at: "2026-01-02T10:05:00.000Z" },
    });
  });

  it("uses the latest running revision and keeps a stop control with tracking hidden", async () => {
    mock.timer.mockReturnValue({ data: running });
    const user = show({ tracking: false });
    mock.command.mockResolvedValueOnce({ ...stopped, discarded: [] });
    expect(screen.getByText("Running")).toBeVisible();
    expect(screen.queryByRole("button", { name: "Pause" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Stop" }));
    expect(mock.command).toHaveBeenLastCalledWith({ revision: 6, action: { type: "stop" } });
    expect(mock.success).not.toHaveBeenCalled();
  });

  it("counts parallel seconds once and rejects a nonexistent wall-clock time", () => {
    const intervals = [
      { start_at: "2026-03-08T06:30:00Z", end_at: "2026-03-08T07:20:00Z" },
      { start_at: "2026-03-08T06:50:00Z", end_at: null },
    ];
    expect(trackingUnionSeconds(intervals, Date.parse("2026-03-08T07:30:00Z"))).toBe(3600);
    expect(trackingInstant("2026-03-08T02:10", "America/New_York")).toBeNull();
    expect(trackingInstant("2026-03-08T03:10", "America/New_York")).toBe(
      "2026-03-08T07:10:00.000Z",
    );
  });
});

describe("Timer keyboard shortcuts and access", () => {
  it.each([
    { code: "Enter" },
    { repeat: true },
    { metaKey: true },
    { ctrlKey: true },
    { altKey: true },
    { shiftKey: true },
  ])("lets the page handle a modified or unrelated keydown (%j)", (options) => {
    show();
    expect(fireEvent.keyDown(document.body, { key: " ", code: "Space", ...options })).toBe(true);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(mock.command).not.toHaveBeenCalled();
  });

  it("preserves Space on interactive children and while another dialog has focus", () => {
    const { rerender } = render(
      timerTree({
        children: (
          <main>
            <button type="button">
              <span>Button child</span>
            </button>
            <a href="#time">Time link</a>
            <input aria-label="Time search" />
            <select aria-label="Task filter">
              <option>All</option>
            </select>
            <textarea aria-label="Time note" />
            <div contentEditable suppressContentEditableWarning>
              <span>Time editor</span>
            </div>
          </main>
        ),
      }),
    );
    for (const target of [
      screen.getByText("Button child"),
      screen.getByRole("link", { name: "Time link" }),
      screen.getByRole("textbox", { name: "Time search" }),
      screen.getByRole("combobox", { name: "Task filter" }),
      screen.getByRole("textbox", { name: "Time note" }),
      screen.getByText("Time editor"),
    ]) {
      expect(fireEvent.keyDown(target, { key: " ", code: "Space" })).toBe(true);
    }
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    rerender(timerTree({ children: <div role="dialog" aria-label="Another task dialog" /> }));
    expect(fireEvent.keyDown(document.body, { key: " ", code: "Space" })).toBe(true);
    expect(screen.getAllByRole("dialog")).toHaveLength(1);
  });

  it.each([null, false])(
    "does not capture Space when keyboard handling is off (%s)",
    (keyboard) => {
      show({ keyboard });
      expect(fireEvent.keyDown(document.body, { key: " ", code: "Space" })).toBe(true);
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    },
  );

  it("does not capture Space with tracking hidden, loading, saving, or while the picker is open", async () => {
    const view = render(timerTree({ tracking: false }));
    const press = () => fireEvent.keyDown(document.body, { key: " ", code: "Space" });
    expect(press()).toBe(true);
    mock.timer.mockReturnValue({ data: undefined });
    view.rerender(timerTree());
    expect(screen.getByRole("button", { name: "Start timer" })).toBeDisabled();
    expect(press()).toBe(true);
    mock.timer.mockReturnValue({ data: stopped });
    mock.pending.mockReturnValue(true);
    view.rerender(timerTree());
    expect(press()).toBe(true);
    mock.pending.mockReturnValue(false);
    view.rerender(timerTree());
    expect(press()).toBe(false);
    const dialog = within(screen.getByRole("dialog", { name: "Start timer" }));
    expect(press()).toBe(true);
    await userEvent.setup().click(dialog.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(mock.command).not.toHaveBeenCalled();
  });

  it.each([
    { kind: "human", role: "guest" },
    { kind: "agent", role: "owner" },
  ] as const)(
    "enforces workspace permissions for %j even through context actions",
    async (membership) => {
      function ExternalActions() {
        const controls = useTrackingTimer();
        return (
          <>
            <button type="button" onClick={() => controls?.openStart()}>
              Start from task
            </button>
            <button type="button" onClick={() => void controls?.run({ type: "pause" })}>
              Pause from task
            </button>
          </>
        );
      }
      const user = show({
        data: { ...workspace, me: { ...workspace.me, ...membership } },
        children: <ExternalActions />,
      });
      expect(mock.timer).toHaveBeenLastCalledWith("w", "");
      expect(screen.queryByRole("button", { name: "Start timer" })).not.toBeInTheDocument();
      await user.click(screen.getByRole("button", { name: "Start from task" }));
      await user.click(screen.getByRole("button", { name: "Pause from task" }));
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
      expect(mock.command).not.toHaveBeenCalled();
    },
  );
});

describe("Timer recovery and actions", () => {
  it("restores the authoritative running timer after remount and uses revisions from another tab", async () => {
    const clock = vi.spyOn(Date, "now").mockReturnValue(Date.parse("2026-01-02T09:05:00Z"));
    document.title = "Orbit tasks";
    mock.timer.mockReturnValue({ data: running });
    const first = render(timerTree());
    expect(screen.getByRole("button", { name: "Pause" })).toBeEnabled();
    expect(document.title).toBe("● 0:05:00 A-1");
    first.unmount();
    expect(document.title).toBe("Orbit tasks");

    const refreshed = {
      ...running,
      state: { ...running.state, revision: 10 },
    };
    mock.timer.mockReturnValue({ data: refreshed });
    const restored = render(timerTree());
    const user = userEvent.setup();
    expect(screen.getByRole("button", { name: "Pause" })).toBeEnabled();
    await user.click(screen.getByRole("button", { name: "Pause" }));
    expect(mock.command).toHaveBeenLastCalledWith({ revision: 10, action: { type: "pause" } });

    clock.mockReturnValue(Date.parse("2026-01-02T09:07:00Z"));
    mock.timer.mockReturnValue({
      data: { ...running, state: { ...running.state, status: "paused", revision: 12 } },
    });
    restored.rerender(timerTree());
    expect(screen.getByRole("button", { name: "Resume" })).toBeEnabled();
    expect(document.title).toBe("Orbit tasks");
    fireEvent.keyDown(document.body, { key: " ", code: "Space" });
    expect(mock.command).toHaveBeenLastCalledWith({ revision: 12, action: { type: "resume" } });
  });

  it.each([
    [
      new TimeTrackingError("PT409"),
      "The timer changed on another device. Check its current state and try again.",
    ],
    [
      new TimeTrackingError("PT409", undefined, "overlap"),
      "This timer change overlaps recorded time. Choose another start or stop time.",
    ],
    [new Error("unavailable"), "Could not save the tracking change."],
  ])("shows an actionable error when a command fails", async (failure, message) => {
    mock.timer.mockReturnValue({ data: running });
    mock.command.mockRejectedValueOnce(failure);
    const user = show();
    await user.click(screen.getByRole("button", { name: "Pause" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(message);
    expect(screen.getByRole("button", { name: "Pause" })).toBeEnabled();
    await user.click(screen.getByRole("button", { name: "Pause" }));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(mock.command).toHaveBeenCalledTimes(2);
  });

  it("retries a failed query from the timer header", async () => {
    const refetch = vi.fn();
    mock.timer.mockReturnValue({ data: undefined, isError: true, refetch });
    const user = show();
    expect(screen.getByText("Timer unavailable")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Retry" }));
    expect(refetch).toHaveBeenCalledOnce();
    expect(mock.command).not.toHaveBeenCalled();
  });

  it("offers undo for discarded short intervals and reports restore failure", async () => {
    const discarded = [{ intervalId: "first" }, { intervalId: "second" }];
    mock.timer.mockReturnValue({ data: running });
    mock.command.mockResolvedValue({ ...stopped, discarded });
    mock.restore.mockRejectedValueOnce(new Error("restore unavailable"));
    const user = show();
    await user.click(screen.getByRole("button", { name: "Stop" }));
    expect(mock.success).toHaveBeenCalledWith("A timer interval under five seconds was removed", {
      action: { label: "Undo", onClick: expect.any(Function) },
    });
    const undo = mock.success.mock.calls[0][1].action.onClick as () => void;
    await act(async () => undo());
    expect(mock.restore.mock.calls).toEqual(
      discarded.map((entry) => [{ ...entry, action: { type: "restore_interval" } }]),
    );
    expect(mock.error).toHaveBeenCalledWith("Could not save the tracking change.");
  });

  it.each([
    ["Pause at…", "pause"],
    ["Stop at…", "stop"],
  ])("validates the moment before applying %s", async (menuLabel, action) => {
    vi.spyOn(Date, "now").mockReturnValue(Date.parse("2026-01-02T09:10:00Z"));
    mock.timer.mockReturnValue({ data: { ...running, clockOffset: 60_000 } });
    const user = show();
    await user.click(screen.getByRole("button", { name: "Timer actions" }));
    await user.click(screen.getByRole("menuitem", { name: menuLabel }));
    const dialog = within(screen.getByRole("dialog", { name: menuLabel }));
    const moment = dialog.getByLabelText("Date and time");
    expect(moment).toHaveValue("2026-01-02T09:11");
    fireEvent.change(moment, { target: { value: "2026-01-02T09:12" } });
    await user.click(dialog.getByRole("button", { name: "Save" }));
    expect(dialog.getByRole("alert")).toHaveTextContent("Enter a valid local time up to now.");
    expect(mock.command).not.toHaveBeenCalled();
    fireEvent.change(moment, { target: { value: "2026-01-02T09:11" } });
    await user.click(dialog.getByRole("button", { name: "Save" }));
    expect(mock.command).toHaveBeenLastCalledWith({
      revision: 6,
      action: { type: action, at: "2026-01-02T09:11:00.000Z" },
    });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
});

describe("Away intervals", () => {
  function visibilityClock() {
    const start = Date.parse("2026-01-02T10:00:00Z");
    const now = vi.spyOn(Date, "now").mockReturnValue(start);
    const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(false);
    return (minutes: number, visibility: "hide" | "show") => {
      now.mockReturnValue(start + minutes * 60_000);
      hidden.mockReturnValue(visibility === "hide");
      fireEvent(document, new Event("visibilitychange"));
    };
  }

  it.each([
    ["Pause at…", { type: "pause", at: "2026-01-02T10:02:00.000Z" }],
    ["Stop at…", { type: "stop", at: "2026-01-02T10:02:00.000Z" }],
    ["Stop", { type: "stop" }],
  ])(
    "offers %s at the away threshold using the first hide and server clock",
    async (label, action) => {
      const setVisibility = visibilityClock();
      mock.timer.mockReturnValue({ data: { ...running, clockOffset: 120_000 } });
      const data = {
        ...workspace,
        settings: { ...workspace.settings, time_zone: "America/New_York" },
      };
      const user = show({ data });
      setVisibility(0, "hide");
      setVisibility(4, "hide");
      setVisibility(15, "show");
      const dialog = within(screen.getByRole("dialog", { name: "You were away" }));
      expect(
        dialog.getByText("The timer kept running while you were away from 05:02."),
      ).toBeVisible();
      await user.click(dialog.getByRole("button", { name: label }));
      expect(mock.command).toHaveBeenLastCalledWith({ revision: 6, action });
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    },
  );

  it("ignores short gaps, preserves an open dialog, and allows keeping time", async () => {
    const setVisibility = visibilityClock();
    mock.timer.mockReturnValue({ data: running });
    const user = show();
    setVisibility(0, "hide");
    setVisibility(14, "show");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    setVisibility(30, "show");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Timer actions" }));
    await user.click(screen.getByRole("menuitem", { name: "Pause at…" }));
    setVisibility(31, "hide");
    setVisibility(47, "show");
    expect(screen.getByRole("dialog", { name: "Pause at…" })).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    setVisibility(50, "hide");
    setVisibility(65, "show");
    const prompt = within(screen.getByRole("dialog", { name: "You were away" }));
    await user.click(prompt.getByRole("button", { name: "Keep the time" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(mock.command).not.toHaveBeenCalled();
  });

  it("releases the away listener after the running timer is unmounted", () => {
    const subscribe = vi.spyOn(document, "addEventListener");
    const unsubscribe = vi.spyOn(document, "removeEventListener");
    const setVisibility = visibilityClock();
    mock.timer.mockReturnValue({ data: running });
    const first = render(timerTree());
    setVisibility(0, "hide");
    const listener = subscribe.mock.calls.find(([event]) => event === "visibilitychange")?.[1];
    first.unmount();
    expect(typeof listener).toBe("function");
    expect(unsubscribe).toHaveBeenCalledWith("visibilitychange", listener);
    setVisibility(16, "show");
    render(timerTree());
    setVisibility(17, "show");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    setVisibility(20, "hide");
    setVisibility(35, "show");
    expect(screen.getByRole("dialog", { name: "You were away" })).toBeVisible();
  });

  it("clears the old away timestamp when tracking is hidden or the timer pauses", () => {
    const setVisibility = visibilityClock();
    mock.timer.mockReturnValue({ data: running });
    const view = render(timerTree());
    setVisibility(0, "hide");
    view.rerender(timerTree({ tracking: false }));
    setVisibility(16, "show");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    view.rerender(timerTree());
    setVisibility(17, "show");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

    setVisibility(20, "hide");
    mock.timer.mockReturnValue({
      data: { ...running, state: { ...running.state, status: "paused" } },
    });
    view.rerender(timerTree());
    setVisibility(36, "show");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    mock.timer.mockReturnValue({ data: running });
    view.rerender(timerTree());
    setVisibility(37, "show");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
});

describe("Timer sessions and header", () => {
  it("selects the primary session by ID, skips deleted and finished sessions, and finishes the intended parallel session", async () => {
    vi.spyOn(Date, "now").mockReturnValue(Date.parse("2026-01-02T09:10:00Z"));
    mock.timer.mockReturnValue({
      data: {
        ...running,
        clockOffset: 30_000,
        sessions: [
          { id: "parallel", title: "Parallel writing", finished_at: null },
          ...running.sessions,
          { id: "finished", title: "Finished work", finished_at: "2026-01-02T08:30:00Z" },
          { id: "deleted", title: "Deleted work", deleted_at: "2026-01-02T08:30:00Z" },
        ],
        intervals: [
          {
            session_id: "parallel",
            start_at: "2026-01-02T09:04:00Z",
            end_at: "2026-01-02T09:08:00Z",
            task_identifier_snapshot: "B-1",
          },
          {
            session_id: "deleted",
            start_at: "2026-01-02T08:00:00Z",
            end_at: null,
            deleted_at: "2026-01-02T09:09:00Z",
          },
          { ...running.intervals[0], task_title_snapshot: "Review snapshot" },
          {
            session_id: "parallel",
            start_at: "2026-01-02T09:08:00Z",
            end_at: null,
            task_identifier_snapshot: "B-2",
            task_title_snapshot: "Parallel task",
          },
          {
            ...running.intervals[0],
            task_title_snapshot: "Deleted primary entry",
            deleted_at: "2026-01-02T09:09:00Z",
            start_at: "2026-01-02T08:00:00Z",
          },
        ],
      },
    });
    const user = show();
    expect(screen.getByText("Review snapshot")).toBeVisible();
    expect(screen.getByLabelText("Running · 0:10:30")).toHaveTextContent("Running · 0:10:30 · A-1");
    expect(
      screen.queryByRole("button", { name: /Finish (Finished|Deleted) work/ }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Finish A-1" })).toBeEnabled();
    await user.click(screen.getByRole("button", { name: "Finish B-2" }));
    expect(mock.command).toHaveBeenLastCalledWith({
      revision: 6,
      action: { type: "finish_participant", session_id: "parallel" },
    });
  });

  it("uses the first session if the primary disappeared and suppresses task-specific commands without a task", async () => {
    vi.spyOn(Date, "now").mockReturnValue(Date.parse("2026-01-02T09:10:00Z"));
    mock.timer.mockReturnValue({
      data: {
        ...running,
        state: { ...running.state, primary_session_id: "missing" },
        sessions: [{ id: "parallel", title: "Unassigned review", finished_at: null }],
        intervals: [{ session_id: "parallel", start_at: "2026-01-02T09:04:00Z", end_at: null }],
      },
    });
    const user = show();
    expect(screen.getByText("Unassigned review")).toBeVisible();
    expect(document.title).toBe("● 0:06:00 Unassigned review");
    await user.click(screen.getByRole("button", { name: "Timer actions" }));
    expect(
      screen.queryByRole("menuitem", { name: "Continue without a task" }),
    ).not.toBeInTheDocument();
    await user.click(screen.getByRole("menuitem", { name: "Edit start time" }));
    expect(screen.getByLabelText("Date and time")).toHaveValue("2026-01-02T09:04");
  });

  it("switches or adds parallel work from the header menu and can clear the primary task", async () => {
    mock.timer.mockReturnValue({ data: running });
    const user = show();
    const choose = async (label: string) => {
      await user.click(screen.getByRole("button", { name: "Timer actions" }));
      await user.click(screen.getByRole("menuitem", { name: label }));
    };
    await choose("Switch task");
    await user.click(
      within(screen.getByRole("dialog", { name: "Switch task" })).getByRole("button", {
        name: "Cancel",
      }),
    );
    await choose("Work in parallel");
    await user.click(
      within(screen.getByRole("dialog", { name: "Work in parallel" })).getByRole("button", {
        name: "Cancel",
      }),
    );
    await choose("Continue without a task");
    expect(mock.command).toHaveBeenCalledExactlyOnceWith({
      revision: 6,
      action: { type: "switch", task_id: null },
    });
  });
});

describe("Timer context actions and live display", () => {
  it("blocks context actions while hidden, loading, or saving and recovers when data is ready", async () => {
    function ContextActions() {
      const controls = useTrackingTimer();
      const [result, setResult] = React.useState("Unchanged");
      return (
        <>
          <button type="button" onClick={() => controls?.openStart({ planId: "p" })}>
            Start slot from plan
          </button>
          <button
            type="button"
            onClick={() =>
              void controls
                ?.run({ type: "pause" })
                .then((ok) => setResult(ok ? "Saved" : "Unchanged"))
            }
          >
            Pause from elsewhere
          </button>
          <output aria-label="Timer command result">{result}</output>
        </>
      );
    }
    const host = (tracking = true) => timerTree({ tracking, children: <ContextActions /> });
    const mounted = render(host(false));
    const start = () =>
      fireEvent.click(screen.getByRole("button", { name: "Start slot from plan" }));
    const pause = async () => {
      await act(async () => {
        fireEvent.click(screen.getByRole("button", { name: "Pause from elsewhere" }));
      });
    };
    start();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

    mock.timer.mockReturnValue({ data: undefined });
    mounted.rerender(host());
    start();
    await pause();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getByLabelText("Timer command result")).toHaveTextContent("Unchanged");

    mock.timer.mockReturnValue({ data: running });
    mock.pending.mockReturnValue(true);
    mounted.rerender(host());
    start();
    await pause();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(mock.command).not.toHaveBeenCalled();

    mock.pending.mockReturnValue(false);
    mounted.rerender(host());
    start();
    const picker = within(screen.getByRole("dialog", { name: "Start timer" }));
    expect(picker.getByRole("radio", { name: "Morning review" })).toBeChecked();
    fireEvent.click(picker.getByRole("button", { name: "Cancel" }));
    await pause();
    expect(mock.command).toHaveBeenCalledExactlyOnceWith({
      revision: 6,
      action: { type: "pause" },
    });
    expect(screen.getByLabelText("Timer command result")).toHaveTextContent("Saved");
    mock.command.mockRejectedValueOnce(new Error("unavailable"));
    await pause();
    expect(screen.getByLabelText("Timer command result")).toHaveTextContent("Unchanged");
    expect(screen.getByRole("alert")).toHaveTextContent("Could not save the tracking change.");
  });

  it("ticks the timer display and preserves the original tab title after details are hidden and unmounted", () => {
    vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] });
    vi.setSystemTime(new Date("2026-01-02T09:00:15Z"));
    document.title = "Work overview";
    mock.timer.mockReturnValue({ data: running });
    const view = render(timerTree());
    expect(screen.getByLabelText("Running · 0:00:15")).toBeVisible();
    expect(document.title).toBe("● 0:00:15 A-1");
    act(() => vi.advanceTimersByTime(2000));
    expect(screen.getByLabelText("Running · 0:00:17")).toBeVisible();
    expect(document.title).toBe("● 0:00:17 A-1");
    view.rerender(timerTree({ tracking: false }));
    expect(screen.queryByLabelText("Running · 0:00:17")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Stop" })).toBeEnabled();
    expect(document.title).toBe("● Running");
    view.unmount();
    expect(document.title).toBe("Work overview");
  });

  it("clears local-time validation after correction and after dismissal", async () => {
    vi.spyOn(Date, "now").mockReturnValue(Date.parse("2026-03-08T12:00:00Z"));
    mock.timer.mockReturnValue({ data: running });
    const local = {
      ...workspace,
      settings: { ...workspace.settings, time_zone: "America/New_York" },
    };
    show({ data: local, children: <ParticipantEditButton sessionId="s" /> });
    const edit = screen.getByRole("button", { name: "Edit participant" });
    fireEvent.click(edit);
    const dialog = within(screen.getByRole("dialog", { name: "Edit start time" }));
    expect(dialog.queryByRole("alert")).not.toBeInTheDocument();
    fireEvent.change(dialog.getByLabelText("Date and time"), {
      target: { value: "2026-03-08T02:10" },
    });
    fireEvent.click(dialog.getByRole("button", { name: "Save" }));
    expect(dialog.getByRole("alert")).toHaveTextContent("Enter a valid local time up to now.");
    expect(mock.command).not.toHaveBeenCalled();
    fireEvent.change(dialog.getByLabelText("Date and time"), {
      target: { value: "2026-03-08T03:10" },
    });
    mock.command.mockRejectedValueOnce(new Error("unavailable"));
    await act(async () => fireEvent.click(dialog.getByRole("button", { name: "Save" })));
    expect(dialog.getByRole("alert")).toHaveTextContent("Could not save the tracking change.");
    fireEvent.change(dialog.getByLabelText("Date and time"), {
      target: { value: "2026-03-08T02:10" },
    });
    fireEvent.click(dialog.getByRole("button", { name: "Save" }));
    expect(dialog.getByText("Enter a valid local time up to now.")).toBeVisible();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    fireEvent.click(edit);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
});

describe("Timer lifecycle boundaries", () => {
  it("supports an unmounted provider and hides the idle timer when tracking is disabled", () => {
    document.title = "Work overview";
    const view = render(
      <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
        <TrackingTimerHeader />
      </NextIntlClientProvider>,
    );
    expect(view.container).toBeEmptyDOMElement();
    expect(document.title).toBe("Work overview");
    view.rerender(timerTree({ tracking: false }));
    expect(view.container).toBeEmptyDOMElement();
    view.rerender(timerTree());
    expect(screen.getByRole("button", { name: "Start timer" })).toBeEnabled();
    expect(screen.queryByRole("region", { name: "Work timer" })).not.toBeInTheDocument();
    view.unmount();
    expect(document.title).toBe("Work overview");
  });

  it("stops ticking while paused, restarts on resume and leaves no scheduled ticker after unmount", () => {
    vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] });
    vi.setSystemTime(new Date("2026-01-02T09:00:15Z"));
    document.title = "Work overview";
    const initialTimers = vi.getTimerCount();
    mock.timer.mockReturnValue({ data: running });
    const view = render(timerTree());
    expect(vi.getTimerCount()).toBe(initialTimers + 1);
    mock.timer.mockReturnValue({
      data: {
        ...running,
        state: { ...running.state, status: "paused" },
        intervals: [{ ...running.intervals[0], end_at: "2026-01-02T09:00:15Z" }],
      },
    });
    view.rerender(timerTree());
    expect(screen.getByLabelText("Paused · 0:00:15")).toBeVisible();
    expect(vi.getTimerCount()).toBe(initialTimers);
    expect(document.title).toBe("Work overview");
    document.title = "Changed while paused";
    mock.timer.mockReturnValue({ data: running });
    view.rerender(timerTree());
    act(() => vi.advanceTimersByTime(2000));
    expect(screen.getByLabelText("Running · 0:00:17")).toBeVisible();
    view.unmount();
    expect(vi.getTimerCount()).toBe(initialTimers);
    expect(document.title).toBe("Changed while paused");
  });

  it("does not display a prior participant's task after the sessions disappear", () => {
    mock.timer.mockReturnValue({ data: { ...running, sessions: [] } });
    show();
    expect(screen.getByText("Without a task")).toBeVisible();
    expect(document.title).not.toContain("A-1");
    expect(screen.getByRole("button", { name: "Stop" })).toBeEnabled();
  });

  it("does not use a previous session or leak its title without a timer state", () => {
    document.title = "Work overview";
    mock.timer.mockReturnValue({ data: { ...running, state: null } });
    show();
    expect(screen.getByRole("button", { name: "Start timer" })).toBeEnabled();
    expect(document.title).toBe("Work overview");
  });

  it("restores the original title and removes controls when access is revoked mid-session", () => {
    document.title = "Work overview";
    mock.timer.mockReturnValue({ data: running });
    const view = render(timerTree());
    expect(document.title).toMatch(/A-1$/);
    view.rerender(timerTree({ data: { ...workspace, me: { ...workspace.me, role: "guest" } } }));
    expect(view.container).toBeEmptyDOMElement();
    expect(document.title).toBe("Work overview");
    view.unmount();
  });

  it("keeps the active timer operable when no participant is in the refreshed snapshot", () => {
    mock.timer.mockReturnValue({
      data: { ...running, sessions: [], intervals: [] },
    });
    show();
    expect(screen.getByText("Without a task")).toBeVisible();
    expect(screen.getByLabelText("Running · 0:00:00")).toBeVisible();
    expect(screen.getByRole("button", { name: "Stop" })).toBeEnabled();
    fireEvent.keyDown(screen.getByRole("button", { name: "Timer actions" }), { key: "Enter" });
    expect(screen.getByRole("menuitem", { name: "Pause at…" })).toBeVisible();
    expect(
      screen.queryByRole("menuitem", { name: "Continue without a task" }),
    ).not.toBeInTheDocument();
    expect(screen.queryByRole("menuitem", { name: "Edit start time" })).not.toBeInTheDocument();
  });

  it("keeps all commands disabled while saving and hides group controls when tracking is turned off", () => {
    mock.timer.mockReturnValue({
      data: {
        ...running,
        sessions: [...running.sessions, { id: "parallel", title: null, finished_at: null }],
        intervals: [{ ...running.intervals[0], task_identifier_snapshot: null }],
      },
    });
    mock.pending.mockReturnValue(true);
    const view = render(timerTree());
    expect(screen.getByRole("button", { name: "Timer actions" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Pause" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Stop" })).toBeDisabled();
    expect(screen.getByLabelText(/^Running · /).textContent).toMatch(/^Running · \d+:\d\d:\d\d$/);
    const participants = screen.getByRole("list");
    expect(within(participants).getByText("Review")).toBeVisible();
    expect(within(participants).getByText("Without a task")).toBeVisible();
    for (const button of within(participants).getAllByRole("button")) {
      expect(button).toBeDisabled();
    }
    view.rerender(timerTree({ tracking: false }));
    expect(screen.queryByRole("list")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Timer actions" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Pause" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Stop" })).toBeDisabled();
  });

  it("keeps a moment editor open when the timer snapshot drops during a refetch", () => {
    vi.spyOn(Date, "now").mockReturnValue(Date.parse("2026-01-02T10:00:00Z"));
    mock.timer.mockReturnValue({ data: running });
    const tree = () => timerTree({ children: <ParticipantEditButton sessionId="s" /> });
    const view = render(tree());
    fireEvent.click(screen.getByRole("button", { name: "Edit participant" }));
    const dialog = within(screen.getByRole("dialog", { name: "Edit start time" }));
    expect(dialog.getByLabelText("Date and time")).toHaveValue("2026-01-02T09:00");
    mock.timer.mockReturnValue({ data: undefined });
    view.rerender(tree());
    expect(dialog.getByLabelText("Date and time")).toHaveValue("2026-01-02T09:00");
    fireEvent.click(dialog.getByRole("button", { name: "Save" }));
    expect(screen.getByRole("dialog", { name: "Edit start time" })).toBeVisible();
    expect(mock.command).not.toHaveBeenCalled();
  });
});

it("closes a pending timer picker and releases Space as soon as the user becomes a guest", () => {
  const view = render(timerTree());
  fireEvent.keyDown(document.body, { key: " ", code: "Space" });
  expect(screen.getByRole("dialog", { name: "Start timer" })).toBeVisible();
  view.rerender(timerTree({ data: { ...workspace, me: { ...workspace.me, role: "guest" } } }));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(fireEvent.keyDown(document.body, { key: " ", code: "Space" })).toBe(true);
  view.rerender(timerTree());
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(mock.command).not.toHaveBeenCalled();
});
