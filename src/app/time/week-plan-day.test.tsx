import React from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { TimePlan } from "@/hooks/use-time-plans";
import type { TimeTask } from "@/hooks/use-time-tasks";
import messages from "@/messages/en.json";
import { PlanDayLoad, PlanSlotMenu } from "./week-plan-day";

const hooks = vi.hoisted(() => ({ tracking: vi.fn(), start: vi.fn() }));
vi.mock("./tracking-timer", () => ({ useTrackingTimer: hooks.tracking }));
vi.mock("./tracking-entry", () => ({
  TrackingEntryDialog: ({
    target,
    onClose,
  }: {
    target: { title: string; date: string; durationMinutes: number };
    onClose: () => void;
  }) => (
    <button onClick={onClose}>
      Record {target.title} on {target.date} for {target.durationMinutes} minutes
    </button>
  ),
}));

const text = messages.time.planner;
const repeats = messages.time.repeat;
const tracking = messages.time.tracking;
const date = "2028-03-01";
const task = {
  id: "task-1",
  title: "Budget task",
  completed_at: null,
  canceled_at: null,
} as TimeTask;
const plan = {
  id: "slot",
  member_id: "member",
  plan_date: date,
  time_zone: "UTC",
  source: "native",
  time_mode: "timed",
  starts_at: "2028-03-01T10:00:00Z",
  duration_minutes: 45,
  kind: "task",
  task_id: task.id,
} as TimePlan;

function frame(children: React.ReactNode) {
  return (
    <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
      {children}
    </NextIntlClientProvider>
  );
}

function showMenu(
  patch: Partial<TimePlan> = {},
  options: Partial<React.ComponentProps<typeof PlanSlotMenu>> = {},
) {
  const onOpen = vi.fn();
  const onRepeat = vi.fn();
  const onAction = vi.fn();
  const onCompleteTask = vi.fn();
  const onReorder = vi.fn();
  const slot = { plan: { ...plan, ...patch }, title: "Budget task", editable: true, task };
  render(
    frame(
      <PlanSlotMenu
        slot={slot}
        onOpen={onOpen}
        onRepeat={onRepeat}
        onAction={onAction}
        onCompleteTask={onCompleteTask}
        onReorder={onReorder}
        {...options}
      />,
    ),
  );
  const open = () =>
    fireEvent.keyDown(screen.getByRole("button", { name: "Actions for Budget task" }), {
      key: "Enter",
    });
  return { onOpen, onRepeat, onAction, onCompleteTask, onReorder, open, slot };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2028-03-01T12:00:00Z"));
  hooks.tracking
    .mockReset()
    .mockReturnValue({ canUse: true, show: true, memberId: "member", openStart: hooks.start });
  hooks.start.mockClear();
});
afterEach(() => vi.useRealTimers());

it("caps the day meter at its goal but announces the actual load and unestimated slots", () => {
  const plans = [plan, { ...plan, id: "unknown", time_mode: "date_only", duration_minutes: null }];
  const { rerender } = render(frame(<PlanDayLoad plans={plans} goal={30} />));
  const meter = screen.getByRole("meter", { name: text.dayGoal });
  expect(meter).toHaveAttribute("aria-valuemax", "30");
  expect(meter).toHaveAttribute("aria-valuenow", "30");
  expect(meter).toHaveAttribute("aria-valuetext", "Planned 45 of 30 min");
  expect(screen.getByText("1 without an estimate")).toBeVisible();
  expect(meter.querySelector("svg")).toHaveAttribute("aria-hidden", "true");
  rerender(frame(<PlanDayLoad plans={plans} goal={60} compact />));
  expect(meter).toHaveAttribute("aria-valuenow", "45");
  expect(meter.querySelector("svg")).toBeNull();
  expect(screen.queryByText("1 without an estimate")).toBeNull();
  rerender(frame(<PlanDayLoad plans={plans} />));
  expect(screen.queryByRole("meter")).toBeNull();
  expect(screen.getByText("45 min")).toBeVisible();
});

const moved = { ...plan, series_id: "series", occurrence_date: "2028-02-28" };
it.each([
  [repeats.editOne, "onOpen", [{ plan: moved, date }]],
  [text.move, "onOpen", [{ plan: moved, date, intent: "move" }]],
  [text.nextWeek, "onOpen", [{ plan: moved, date: "2028-03-08", intent: "move" }]],
  [repeats.editFuture, "onRepeat", [{ date: "2028-02-28", plan: moved }]],
  [repeats.end, "onRepeat", [{ date: "2028-02-28", plan: moved, action: "end" }]],
  [text.moveUp, "onReorder", [moved, -1]],
  [text.completeTask, "onCompleteTask", [task]],
  [repeats.removeOne, "onAction", [moved, "trash"]],
] as const)("routes %s to the correct slot or original occurrence", (label, callback, args) => {
  const menu = showMenu(moved);
  menu.open();
  fireEvent.click(screen.getByRole("menuitem", { name: label }));
  expect(menu[callback]).toHaveBeenLastCalledWith(...args);
  expect(screen.queryByRole("menu")).toBeNull();
});

it("records a past slot with its original duration and starts tracking only for its owner", () => {
  const { open } = showMenu();
  open();
  fireEvent.click(screen.getByRole("menuitem", { name: tracking.start }));
  expect(hooks.start).toHaveBeenCalledWith({
    planId: plan.id,
    taskId: task.id,
    title: "Budget task",
  });
  open();
  fireEvent.click(screen.getByRole("menuitem", { name: tracking.recordAsTime }));
  const record = screen.getByRole("button", {
    name: "Record Budget task on 2028-03-01 for 45 minutes",
  });
  expect(record).toBeVisible();
  fireEvent.click(record);
  expect(screen.queryByRole("button", { name: /Record Budget task/ })).toBeNull();
});

it.each([
  ["peer slot", { member_id: "other-member" }, {}],
  ["deleted slot", { deleted_at: date }, {}],
  ["canceled slot", { canceled_at: date }, {}],
  ["hidden tracking", {}, { show: false }],
  ["no permission", {}, { canUse: false }],
] as const)("omits tracking and recording for a %s", (_label, patch, permissions) => {
  hooks.tracking.mockReturnValue({ canUse: true, show: true, memberId: "member", ...permissions });
  const { open } = showMenu(patch);
  open();
  expect(screen.queryByRole("menuitem", { name: tracking.start })).toBeNull();
  expect(screen.queryByRole("menuitem", { name: tracking.recordAsTime })).toBeNull();
  expect(screen.getByRole("menuitem", { name: text.edit })).toBeVisible();
});

it("allows timed work to start before its end without offering a retroactive entry yet", () => {
  const { open } = showMenu({ starts_at: "2028-03-01T11:30:00Z" });
  open();
  expect(screen.getByRole("menuitem", { name: tracking.start })).toBeVisible();
  expect(screen.queryByRole("menuitem", { name: tracking.recordAsTime })).toBeNull();
});
