import React from "react";
import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { beforeEach, describe, expect, it, vi } from "vitest";
import messages from "@/messages/en.json";
import type { TimeWorkspace } from "@/hooks/use-time-workspace";
import { trackingInstant, trackingUnionSeconds } from "./tracking-model";
import { TrackingTimerHeader, TrackingTimerProvider } from "./tracking-timer";

const mock = vi.hoisted(() => ({ timer: vi.fn(), command: vi.fn() }));
vi.mock("@/hooks/use-time-tracking", () => ({
  TimeTrackingError: class extends Error {},
  useTimeTimer: mock.timer,
  useTimeTimerCommand: () => ({ mutateAsync: mock.command }),
}));
vi.mock("@/hooks/use-time-catalog", () => ({
  useTimeCatalog: () => ({ data: { projects: [], teams: [] } }),
}));
vi.mock("@/hooks/use-time-tracking-entries", () => ({
  useTimeWorkMutation: () => ({ mutateAsync: vi.fn() }),
}));
vi.mock("@/hooks/use-time-plans", () => ({
  useTimePlans: () => ({
    data: [{ id: "p", title: "Morning review", team_id: "a", task_id: null }],
  }),
}));
vi.mock("@/hooks/use-time-tasks", () => ({
  useTimeTasks: () => ({ data: { tasks: [] } }),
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
function show({ tracking = true, keyboard = true } = {}) {
  render(
    <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
      <TrackingTimerProvider
        data={{ ...workspace, settings: { ...workspace.settings, show_time_tracking: tracking } }}
        keyboardEnabled={keyboard}
      >
        <TrackingTimerHeader />
      </TrackingTimerProvider>
    </NextIntlClientProvider>,
  );
  return userEvent.setup();
}

beforeEach(() => {
  mock.timer.mockReturnValue({ data: stopped });
  mock.command.mockReset().mockResolvedValue(stopped);
});

describe("Work timer", () => {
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

  it("uses the latest running revision and keeps a stop control with tracking hidden", async () => {
    mock.timer.mockReturnValue({ data: running });
    const user = show({ tracking: false });
    expect(screen.getByText("Running")).toBeVisible();
    expect(screen.queryByRole("button", { name: "Pause" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Stop" }));
    expect(mock.command).toHaveBeenLastCalledWith({ revision: 6, action: { type: "stop" } });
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
