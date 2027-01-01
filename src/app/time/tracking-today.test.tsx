import React from "react";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { Toaster } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TimeTrackingError } from "@/hooks/use-time-tracking";
import type { TrackingEntry } from "@/hooks/use-time-tracking-entries";
import type { TimeWorkspace } from "@/hooks/use-time-workspace";
import messages from "@/messages/en.json";
import { TrackingTimerProvider } from "./tracking-timer";
import {
  TrackingActualScale,
  TrackingDayLoad,
  TrackingTodayRecords,
  useTrackingToday,
} from "./tracking-today";
import {
  trackingDaySlices,
  trackingDayTotals,
  trackingRetimedRange,
  trackingScalePositions,
} from "./tracking-today-model";

const capture = vi.hoisted(() => ({
  mutate: vi.fn(),
  pending: false,
  entries: vi.fn(),
  timer: vi.fn(),
  command: vi.fn(),
}));
vi.mock("@/hooks/use-time-tracking-entries", () => ({
  useTimeWorkEntries: capture.entries,
  useTimeWorkMutation: () => ({ mutateAsync: capture.mutate, isPending: capture.pending }),
}));
vi.mock("@/hooks/use-time-tracking", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/hooks/use-time-tracking")>()),
  useTimeTimer: capture.timer,
  useTimeTimerCommand: () => ({ mutateAsync: capture.command }),
}));
vi.mock("@/hooks/use-time-catalog", () => ({
  useTimeCatalog: () => ({ data: { projects: [], teams: [] } }),
}));
vi.mock("@/hooks/use-time-tasks", () => ({ useTimeTasks: () => ({ data: { tasks: [] } }) }));

const workspace: TimeWorkspace = {
  workspace: {
    id: "w",
    name: "Family",
    mode: "family",
    time_zone: "America/New_York",
    team_creation_policy: "admins",
  },
  me: {
    id: "m",
    display_name: "Ana",
    handle: "ana",
    role: "owner",
    kind: "human",
    status: "active",
    email: null,
  },
  settings: {
    member_id: "m",
    time_zone: null,
    show_time_tracking: true,
    closed_on_top: false,
    default_team_id: null,
  },
  members: [],
  teams: [],
  links: [],
  candidates: [],
};
const date = "2026-03-08";
const now = Date.parse("2026-03-10T12:00:00Z");
function record(values: Partial<TrackingEntry>) {
  return {
    id: "s1",
    member_id: "m",
    session_id: "session",
    task_title_snapshot: "Logged work",
    start_at: "2026-03-08T06:30:00Z",
    end_at: "2026-03-08T07:30:00Z",
    tz: "America/New_York",
    source: "manual",
    revision: 3,
    session: { is_unplanned: false },
    ...values,
  } as TrackingEntry;
}
function frame(component: React.ReactNode) {
  return (
    <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
      {component}
      <Toaster />
    </NextIntlClientProvider>
  );
}

function show(component: React.ReactNode) {
  const { rerender } = render(frame(component));
  return { rerender: (child: React.ReactNode) => rerender(frame(child)), user: userEvent.setup() };
}

beforeEach(() => {
  capture.pending = false;
  capture.mutate.mockReset().mockResolvedValue({});
  capture.entries.mockReset().mockReturnValue({ data: [] });
  capture.timer.mockReset().mockReturnValue({});
  capture.command.mockReset().mockResolvedValue({});
});

afterEach(() => vi.useRealTimers());

describe("Actual time on Today", () => {
  it("clips by the recorded zone and merges concurrent intervals", () => {
    const slices = trackingDaySlices(
      [
        record({
          id: "overnight",
          start_at: "2026-03-08T04:30:00Z",
          end_at: "2026-03-08T06:30:00Z",
        }),
        record({
          id: "parallel",
          source: "timer",
          start_at: "2026-03-08T05:30:00Z",
          end_at: "2026-03-08T07:30:00Z",
        }),
      ],
      date,
      now,
    );
    expect(slices[0].startClipped).toBe(true);
    expect(trackingDayTotals(slices, now).actual).toBe(9000);
    expect(trackingScalePositions(slices, date).map((slice) => slice.lanes)).toEqual([2, 2]);
  });

  it("allows keyboard changes by one minute and disables the clipped boundary", () => {
    const slices = trackingDaySlices(
      [record({ start_at: "2026-03-08T04:30:00Z", end_at: "2026-03-08T06:30:00Z" })],
      date,
      now,
    );
    show(
      <TrackingActualScale
        slices={slices}
        data={workspace}
        date={date}
        now={now}
        hourHeight={68}
      />,
    );
    expect(screen.queryByRole("button", { name: /Adjust start/ })).not.toBeInTheDocument();
    fireEvent.keyDown(screen.getByRole("button", { name: /Adjust end/ }), { key: "ArrowDown" });
    expect(capture.mutate).toHaveBeenLastCalledWith({
      id: "s1",
      revision: 3,
      action: {
        type: "edit_interval",
        start_at: "2026-03-08T04:30:00.000Z",
        end_at: "2026-03-08T06:31:00.000Z",
      },
    });
  });

  it("shows approximate actuals off the scale without duplicating timed records", () => {
    const slices = trackingDaySlices(
      [
        record({ id: "timed", task_title_snapshot: "Timed record" }),
        record({
          id: "approximate",
          is_time_approximate: true,
          source: "from_plan",
          task_title_snapshot: "From the plan",
        }),
      ],
      date,
      now,
    );
    show(<TrackingTodayRecords slices={slices} data={workspace} now={now} scale />);
    expect(screen.getByRole("heading", { name: "Recorded without an exact time" })).toBeVisible();
    expect(screen.getByText("From the plan")).toBeVisible();
    expect(screen.getAllByRole("heading")).toHaveLength(1);
    expect(screen.queryByText("Timed record")).not.toBeInTheDocument();
  });
});

it("reports unioned actual time against a goal, alongside overlapping source totals", () => {
  const slices = trackingDaySlices(
    [
      record({ id: "manual" }),
      record({
        id: "timer",
        source: "timer",
        start_at: "2026-03-08T07:00:00Z",
        end_at: "2026-03-08T08:00:00Z",
      }),
    ],
    date,
    now,
  );
  const props = { slices, now, planned: 135, goal: 120, pending: false, failed: false };
  const { rerender } = show(<TrackingDayLoad {...props} />);
  const meter = screen.getByRole("meter", { name: "Daily time goal" });
  expect(meter).toHaveAttribute("aria-valuetext", "Recorded 1:30 of 2:00");
  expect(meter).toHaveAttribute("aria-valuenow", "5400");
  expect(meter.style.background).toContain("75%");
  expect(meter.querySelector("svg")).toBeNull();
  expect(screen.getByText("0:30 left to the goal")).toBeVisible();
  expect(screen.getByText("Plan 2:15")).toBeVisible();
  expect(screen.getByText("Manual 1:00")).toBeVisible();
  expect(screen.getByText("Timer 1:00")).toBeVisible();
  expect(screen.queryByText(/From plan/)).not.toBeInTheDocument();

  rerender(<TrackingDayLoad {...props} goal={60} />);
  expect(screen.getByRole("meter")).toHaveAttribute("aria-valuenow", "3600");
  expect(screen.getByText("0:00 left to the goal")).toBeVisible();
  expect(meter.style.background).toContain("100%");
  expect(meter.querySelector("svg")).toBeVisible();
  rerender(<TrackingDayLoad {...props} pending />);
  expect(screen.getByRole("status")).toHaveTextContent("Loading");
  expect(screen.queryByRole("meter")).not.toBeInTheDocument();
  expect(screen.queryByText("Manual 1:00")).toBeNull();
  expect(screen.queryByText("Timer 1:00")).toBeNull();
  rerender(<TrackingDayLoad {...props} failed />);
  expect(screen.getByRole("alert")).toHaveTextContent("Could not load time records.");
  expect(screen.queryByRole("meter")).not.toBeInTheDocument();
  expect(screen.queryByText("Manual 1:00")).toBeNull();
  expect(screen.queryByText("Timer 1:00")).toBeNull();
  rerender(<TrackingDayLoad {...props} goal={undefined} />);
  expect(screen.queryByText(/left to the goal/)).not.toBeInTheDocument();
  expect(screen.getByText("1:30 recorded")).toBeVisible();
  expect(screen.getByText("Manual 1:00")).toBeVisible();
  rerender(<TrackingDayLoad {...props} slices={[]} />);
  expect(screen.getByText("2:00 left to the goal")).toBeVisible();
  rerender(<TrackingDayLoad {...props} slices={[]} goal={undefined} />);
  const total = screen.getByText("0:00 recorded").closest("p");
  expect(total?.nextElementSibling).toBeNull();
});

it("uses the query clock to update ongoing work and stops counting at the recorded end", () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-03-08T07:29:57Z"));
  const ongoing = record({ end_at: null, source: "timer" });
  const finished = record({
    id: "earlier",
    start_at: "2026-03-08T05:30:00Z",
    end_at: "2026-03-08T06:00:00Z",
  });
  function Load() {
    const { slices, now } = useTrackingToday("w", "m", date);
    return <TrackingDayLoad slices={slices} now={now} planned={0} pending={false} failed={false} />;
  }
  const view = () => (
    <TrackingTimerProvider data={workspace}>
      <Load />
    </TrackingTimerProvider>
  );
  capture.entries.mockReturnValue({});
  capture.timer.mockReturnValue({});
  const { rerender } = show(view());
  expect(screen.getByText("0:00 recorded")).toBeVisible();
  const idleTimers = vi.getTimerCount();
  capture.entries.mockReturnValue({ data: [finished, ongoing] });
  capture.timer.mockReturnValue({ data: { clockOffset: 2000 } });
  rerender(view());
  expect(vi.getTimerCount()).toBe(idleTimers + 1);
  expect(screen.getByText("1:29 recorded")).toBeVisible();
  act(() => vi.advanceTimersByTime(1000));
  expect(screen.getByText("1:30 recorded")).toBeVisible();
  expect(capture.entries).toHaveBeenLastCalledWith("w", {
    memberId: "m",
    from: "2026-03-07T00:00:00Z",
    to: "2026-03-10T00:00:00Z",
  });
  capture.entries.mockReturnValue({
    data: [finished, { ...ongoing, end_at: "2026-03-08T07:30:00Z" }],
  });
  rerender(view());
  expect(vi.getTimerCount()).toBe(idleTimers);
  act(() => vi.advanceTimersByTime(120_000));
  expect(screen.getByText("1:30 recorded")).toBeVisible();
});

it("lists off-plan work separately and clips running records at the end of the selected date", () => {
  const timed = record({
    id: "overnight",
    task_title_snapshot: "Off-plan work",
    source: "timer",
    start_at: "2026-03-09T03:30:00Z",
    end_at: null,
    session: { is_unplanned: true } as TrackingEntry["session"],
  });
  const unrelated = record({ start_at: "2026-03-07T06:30:00Z", end_at: "2026-03-07T07:30:00Z" });
  const slices = trackingDaySlices([timed, unrelated], date, now);
  expect(slices.map(({ record, endClipped }) => [record.id, endClipped])).toEqual([
    ["overnight", true],
  ]);
  show(<TrackingTodayRecords slices={slices} data={workspace} now={now} scale={false} />);
  expect(screen.getByRole("heading", { name: "Off plan · 1" })).toBeVisible();
  expect(screen.getAllByRole("heading")).toHaveLength(1);
  expect(screen.getByText("Off-plan work")).toBeVisible();
  expect(screen.getByText(/23:30–00:00/)).toBeVisible();
  expect(screen.getByTitle("1800 seconds")).toHaveTextContent("0:30");
});

it("rejects repeating keys and infeasible resize, and opens the entry when a save conflicts", async () => {
  const interval = record({ start_at: "2026-03-08T06:30:00Z", end_at: "2026-03-08T06:31:00Z" });
  capture.entries.mockReturnValue({ data: [interval] });
  const slices = trackingDaySlices([interval], date, now);
  const { user } = show(
    <TrackingActualScale slices={slices} data={workspace} date={date} now={now} hourHeight={60} />,
  );
  const end = screen.getByRole("button", { name: "Adjust end · Logged work" });
  fireEvent.keyDown(end, { key: "Home" });
  fireEvent.keyDown(end, { key: "ArrowUp", repeat: true });
  expect(capture.mutate).not.toHaveBeenCalled();
  fireEvent.keyDown(end, { key: "ArrowUp" });
  expect(await screen.findByText(/Enter a valid start and a duration/)).toBeVisible();
  expect(capture.mutate).not.toHaveBeenCalled();

  capture.mutate.mockRejectedValueOnce(new TimeTrackingError("23P01"));
  fireEvent.keyDown(end, { key: "ArrowDown" });
  expect(await screen.findByText("This interval overlaps recorded time.")).toBeVisible();
  screen.getByRole("button", { name: "Edit time record" }).focus();
  await user.keyboard("{Enter}");
  const editor = within(screen.getByRole("dialog", { name: "Edit time record" }));
  expect(editor.getByLabelText("End")).toHaveValue("01:31");
  await user.click(editor.getByRole("button", { name: "Cancel" }));
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
});

it("drags an owned boundary, discards canceled drag and leaves other members read-only", () => {
  const visible = [
    record({}),
    record({
      id: "peer",
      member_id: "peer",
      task_title_snapshot: null,
      session: { title: "Peer review" } as TrackingEntry["session"],
    }),
  ];
  const slices = trackingDaySlices(visible, date, now);
  show(
    <TrackingActualScale slices={slices} data={workspace} date={date} now={now} hourHeight={60} />,
  );
  expect(screen.getByRole("button", { name: "Peer review" })).toBeDisabled();
  expect(
    screen.queryByRole("button", { name: /Adjust start · Peer review/ }),
  ).not.toBeInTheDocument();
  const start = screen.getByRole("button", { name: "Adjust start · Logged work" });
  Object.assign(start, { setPointerCapture: vi.fn() });
  fireEvent.pointerMove(start, { clientY: 15 });
  fireEvent.pointerDown(start, { button: 1, clientY: 15 });
  fireEvent.pointerUp(start, { pointerId: 1 });
  expect(capture.mutate).not.toHaveBeenCalled();
  fireEvent.pointerDown(start, { button: 0, pointerId: 1, clientY: 15 });
  fireEvent.pointerMove(start, { pointerId: 1, clientY: 35 });
  fireEvent.pointerCancel(start, { pointerId: 1 });
  fireEvent.pointerUp(start, { pointerId: 1 });
  expect(capture.mutate).not.toHaveBeenCalled();
  fireEvent.pointerDown(start, { button: 0, pointerId: 1, clientY: 15 });
  fireEvent.pointerMove(start, { pointerId: 1, clientY: 30 });
  fireEvent.pointerUp(start, { pointerId: 1 });
  expect(capture.mutate).toHaveBeenLastCalledWith({
    id: "s1",
    revision: 3,
    action: {
      type: "edit_interval",
      start_at: "2026-03-08T06:45:00.000Z",
      end_at: "2026-03-08T07:30:00.000Z",
    },
  });
});

it("edits a running session through the timer while preserving the original participant", async () => {
  const ongoing = record({ end_at: null });
  const finished = record({ id: "earlier", task_title_snapshot: "Earlier work" });
  capture.entries.mockReturnValue({ data: [finished] });
  const timestamp = Date.parse("2026-03-08T07:50:00Z");
  vi.setSystemTime(timestamp);
  capture.timer.mockReturnValue({
    data: {
      state: { status: "running", revision: 6 },
      intervals: [ongoing],
      clockOffset: 0,
    },
  });
  const slices = trackingDaySlices([ongoing, finished], date, timestamp);
  const scale = (
    <TrackingActualScale
      slices={slices}
      data={workspace}
      date={date}
      now={timestamp}
      hourHeight={60}
    />
  );
  const { user, rerender } = show(scale);
  expect(screen.getByRole("button", { name: "Logged work" })).toBeDisabled();
  rerender(<TrackingTimerProvider data={workspace}>{scale}</TrackingTimerProvider>);
  await user.click(screen.getByRole("button", { name: "Earlier work" }));
  const recordEditor = within(screen.getByRole("dialog", { name: "Edit time record" }));
  expect(recordEditor.getByLabelText("End")).toHaveValue("03:30");
  await user.click(recordEditor.getByRole("button", { name: "Cancel" }));
  await user.click(screen.getByRole("button", { name: "Logged work" }));
  const dialog = within(screen.getByRole("dialog", { name: "Edit start time" }));
  expect(dialog.getByLabelText("Date and time")).toHaveValue("2026-03-08T01:30");
  await user.click(dialog.getByRole("button", { name: "Save" }));
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(capture.command).toHaveBeenLastCalledWith({
    revision: 6,
    action: { type: "edit_start", at: "2026-03-08T06:30:00.000Z", session_id: "session" },
  });
});

it("keeps the recorded-time column aligned with all 24 hours when there are no intervals", () => {
  show(<TrackingActualScale slices={[]} data={workspace} date={date} now={now} hourHeight={68} />);

  const scale = screen.getByLabelText(messages.time.tracking.actual);
  expect(Array.from(scale.children, (guide) => (guide as HTMLElement).style.height)).toEqual(
    Array.from({ length: 24 }, () => "68px"),
  );
});

it("preserves elapsed placement across a repeated hour and rejects future or overlong resizes", () => {
  const fallback = record({ start_at: "2026-11-01T05:45:00Z", end_at: "2026-11-01T06:15:00Z" });
  const slices = trackingDaySlices([fallback], "2026-11-01", Date.parse("2026-11-02T10:00:00Z"));
  expect(
    trackingScalePositions(slices, "2026-11-01").map(({ start, end }) => [start, end]),
  ).toEqual([[105, 135]]);
  expect(
    trackingRetimedRange(fallback, "start", -1440, Date.parse("2026-11-02T10:00:00Z")),
  ).toBeNull();
  expect(trackingRetimedRange(fallback, "end", 1, Date.parse(fallback.end_at!))).toBeNull();
  expect(trackingRetimedRange({ ...fallback, end_at: null }, "end", 1, now)).toBeNull();
});

it.each([
  [new TimeTrackingError("PT409"), "This record changed. Review the latest values and try again."],
  [new Error("unavailable"), "Could not save the tracking change."],
  [new TimeTrackingError("OTHER"), "Could not save the tracking change."],
])("offers a usable record editor after an unsuccessful resize", async (error, message) => {
  const logged = record({});
  capture.entries.mockReturnValue({ data: [logged] });
  capture.mutate.mockRejectedValueOnce(error);
  const slices = trackingDaySlices([logged], date, now);
  const scale = (
    <TrackingActualScale slices={slices} data={workspace} date={date} now={now} hourHeight={60} />
  );
  const { rerender } = show(scale);
  const start = () => screen.getByRole("button", { name: "Adjust start · Logged work" });
  const end = () => screen.getByRole("button", { name: "Adjust end · Logged work" });
  capture.pending = true;
  rerender(React.cloneElement(scale));
  expect(start()).toBeDisabled();
  expect(end()).toBeDisabled();
  capture.pending = false;
  rerender(React.cloneElement(scale));
  expect(end()).toBeEnabled();
  fireEvent.keyDown(end(), { key: "ArrowDown" });
  expect(await screen.findByText(message)).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Edit time record" }));
  const editor = within(screen.getByRole("dialog", { name: "Edit time record" }));
  expect(editor.getByLabelText("End")).toHaveValue("03:30");
});

it("keeps a resize attached to the original pointer, interval and edge", () => {
  const slices = trackingDaySlices(
    [record({}), record({ id: "second", task_title_snapshot: "Second" })],
    date,
    now,
  );
  show(
    <TrackingActualScale slices={slices} data={workspace} date={date} now={now} hourHeight={120} />,
  );
  const start = screen.getByRole("button", { name: "Adjust start · Logged work" });
  const end = screen.getByRole("button", { name: "Adjust end · Logged work" });
  const second = screen.getByRole("button", { name: "Adjust end · Second" });
  const secondStart = screen.getByRole("button", { name: "Adjust start · Second" });
  const firstBar = screen.getByRole("button", { name: "Logged work" }).parentElement!;
  const secondBar = screen.getByRole("button", { name: "Second" }).parentElement!;
  expect(start).toHaveClass("top-0");
  expect(end).toHaveClass("bottom-0");
  expect(firstBar.style.top).toBe("180px");
  expect(firstBar.style.height).toBe("240px");
  expect(firstBar.style.width).toContain("50%");
  expect(secondBar.style.insetInlineStart).toContain("50%");
  Object.assign(start, { setPointerCapture: vi.fn() });
  Object.assign(second, { setPointerCapture: vi.fn() });
  fireEvent.pointerDown(start, { button: 0, pointerId: 1, clientY: 100 });
  fireEvent.pointerMove(start, { pointerId: 1, clientY: 130 });
  expect(firstBar.style.top).toBe("210px");
  expect(firstBar.style.height).toBe("210px");
  expect(secondBar.style.top).toBe("180px");
  fireEvent.pointerUp(second, { pointerId: 2 });
  expect(capture.mutate).not.toHaveBeenCalled();
  fireEvent.pointerMove(start, { pointerId: 2, clientY: 200 });
  fireEvent.pointerCancel(start, { pointerId: 2 });
  fireEvent.pointerDown(second, { button: 0, pointerId: 2, clientY: 190 });
  fireEvent.pointerMove(secondStart, { pointerId: 1, clientY: 220 });
  fireEvent.pointerUp(secondStart, { pointerId: 1 });
  fireEvent.pointerMove(second, { pointerId: 1, clientY: 210 });
  fireEvent.pointerUp(end, { pointerId: 1 });
  expect(capture.mutate).not.toHaveBeenCalled();
  expect(firstBar.style.top).toBe("210px");
  fireEvent.pointerUp(start, { pointerId: 1 });
  expect(capture.mutate).toHaveBeenCalledExactlyOnceWith({
    id: "s1",
    revision: 3,
    action: {
      type: "edit_interval",
      start_at: "2026-03-08T06:45:00.000Z",
      end_at: "2026-03-08T07:30:00.000Z",
    },
  });
});

it("limits previews to the visible day and ignores clicks and right-button drags", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const slices = trackingDaySlices([record({})], date, now);
  show(
    <TrackingActualScale slices={slices} data={workspace} date={date} now={now} hourHeight={60} />,
  );
  const start = screen.getByRole("button", { name: "Adjust start · Logged work" });
  const end = screen.getByRole("button", { name: "Adjust end · Logged work" });
  const bar = screen.getByRole("button", { name: "Logged work" }).parentElement!;
  for (const handle of [start, end]) Object.assign(handle, { setPointerCapture: vi.fn() });
  fireEvent.pointerDown(start, { button: 2, clientY: 80 });
  fireEvent.pointerMove(start, { clientY: 40 });
  fireEvent.pointerUp(start);
  fireEvent.pointerDown(start, { button: 0, pointerId: 7, clientY: 50 });
  fireEvent.pointerUp(start, { pointerId: 7, clientY: 50 });
  await act(async () => vi.advanceTimersByTimeAsync(100));
  expect(capture.mutate).not.toHaveBeenCalled();
  expect(screen.queryByText(messages.time.tracking.invalidRange)).toBeNull();
  fireEvent.pointerDown(start, { button: 0, clientY: 120 });
  fireEvent.pointerMove(start, { clientY: 0 });
  expect(bar.style.top).toBe("0px");
  expect(bar.style.height).toBe("210px");
  fireEvent.pointerCancel(start);
  fireEvent.pointerDown(end, { button: 0, clientY: 210 });
  fireEvent.pointerMove(end, { clientY: 1600 });
  expect(bar.style.height).toBe("1350px");
  fireEvent.pointerMove(end, { clientY: 91 });
  expect(bar.style.height).toBe("22px");
  fireEvent.pointerCancel(end);
  expect(bar.style.height).toBe("120px");
  expect(capture.mutate).not.toHaveBeenCalled();
});

it.each(["guest", "agent"] as const)(
  "prevents %s from resizing even their own intervals",
  (kind) => {
    const data: TimeWorkspace = {
      ...workspace,
      me:
        kind === "guest" ? { ...workspace.me, role: "guest" } : { ...workspace.me, kind: "agent" },
    };
    const slices = trackingDaySlices([record({})], date, now);
    show(<TrackingActualScale slices={slices} data={data} date={date} now={now} hourHeight={60} />);
    expect(screen.getByRole("button", { name: "Logged work" })).toBeDisabled();
    expect(screen.queryAllByRole("button", { name: /Adjust/ })).toHaveLength(0);
  },
);

it("keeps running work read-only while the timer snapshot is unavailable", () => {
  const slices = trackingDaySlices([record({ end_at: null })], date, now);
  const view = () => (
    <TrackingTimerProvider data={workspace}>
      <TrackingActualScale slices={slices} data={workspace} date={date} now={now} hourHeight={60} />
    </TrackingTimerProvider>
  );
  const { rerender } = show(view());
  expect(screen.getByRole("button", { name: "Logged work" })).toBeDisabled();
  capture.timer.mockReturnValue({ data: { state: null, intervals: [], clockOffset: 0 } });
  rerender(view());
  expect(screen.getByRole("button", { name: "Logged work" })).toBeDisabled();
  capture.timer.mockReturnValue({
    data: { state: { status: "paused" }, intervals: [], clockOffset: 0 },
  });
  rerender(view());
  expect(screen.getByRole("button", { name: "Logged work" })).toBeDisabled();
  expect(screen.queryAllByRole("button", { name: /Adjust/ })).toHaveLength(0);
});

it("keeps the repeated hour visible when both timestamps have the same local clock", () => {
  const day = "2026-11-01";
  const slices = trackingDaySlices(
    [record({ start_at: "2026-11-01T05:30:00Z", end_at: "2026-11-01T06:30:00Z" })],
    day,
    Date.parse("2026-11-02T10:00:00Z"),
  );
  expect(trackingScalePositions(slices, day)).toMatchObject([{ start: 90, end: 150 }]);
});

it("reuses the first available lane and carries an overnight session to midnight", () => {
  const records = [
    record({ id: "one", start_at: "2026-03-08T21:00:00Z", end_at: "2026-03-08T22:00:00Z" }),
    record({ id: "two", start_at: "2026-03-08T21:20:00Z", end_at: "2026-03-08T23:00:00Z" }),
    record({ id: "three", start_at: "2026-03-08T22:00:00Z", end_at: "2026-03-09T05:00:00Z" }),
  ];
  expect(trackingScalePositions(trackingDaySlices(records, date, now), date)).toMatchObject([
    { lane: 0, lanes: 2 },
    { lane: 1, lanes: 2 },
    { lane: 0, lanes: 2, end: 1440, endClipped: true },
  ]);
});

it("stretches a record spanning the spring transition to the following midnight", () => {
  const slices = trackingDaySlices(
    [record({ start_at: "2026-03-08T05:30:00Z", end_at: "2026-03-09T04:00:00Z" })],
    date,
    now,
  );
  expect(trackingScalePositions(slices, date)).toMatchObject([{ start: 30, end: 1440 }]);
});
