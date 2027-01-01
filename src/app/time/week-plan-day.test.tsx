import React from "react";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { TimePlan } from "@/hooks/use-time-plans";
import type { TimeTask } from "@/hooks/use-time-tasks";
import messages from "@/messages/en.json";
import type { TrackingEntryTarget } from "./tracking-entry";
import { PlanDayList, PlanDayLoad, PlanSlotMenu } from "./week-plan-day";
import type { PlanSlot } from "./week-plan-model";

const hooks = vi.hoisted(() => ({ tracking: vi.fn(), start: vi.fn(), record: vi.fn() }));
vi.mock("./tracking-timer", () => ({ useTrackingTimer: hooks.tracking }));
vi.mock("./tracking-entry", () => ({
  TrackingEntryDialog: ({
    target,
    onClose,
  }: {
    target: TrackingEntryTarget;
    onClose: () => void;
  }) => {
    if (target.kind !== "create") return null;
    return (
      <button
        onClick={() => {
          hooks.record(target);
          onClose();
        }}
      >
        Record {target.title} on {target.date}
        {target.durationMinutes ? ` for ${target.durationMinutes} minutes` : ""}
      </button>
    );
  },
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
  const slot = options.slot ?? {
    plan: { ...plan, ...patch },
    title: "Budget task",
    editable: true,
    task,
  };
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
    fireEvent.keyDown(
      screen.getByRole("button", { name: `Actions for ${slot.title ?? text.taskSlot}` }),
      {
        key: "Enter",
      },
    );
  return { onOpen, onRepeat, onAction, onCompleteTask, onReorder, open, slot };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2028-03-01T12:00:00Z"));
  hooks.tracking
    .mockReset()
    .mockReturnValue({ canUse: true, show: true, memberId: "member", openStart: hooks.start });
  hooks.start.mockClear();
  hooks.record.mockClear();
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
  expect(meter.parentElement).toHaveClass("text-destructive");
  expect(meter.style.background).toMatch(/--destructive.*100%.*100%/);
  expect(meter.querySelector("svg")).toHaveAttribute("aria-hidden", "true");
  rerender(frame(<PlanDayLoad plans={plans} goal={60} compact />));
  expect(meter).toHaveAttribute("aria-valuenow", "45");
  expect(meter.parentElement).not.toHaveClass("text-destructive");
  expect(meter.style.background).toMatch(/currentcolor.*75%.*75%/i);
  expect(meter.querySelector("svg")).toBeNull();
  expect(screen.getByText("45 / 60 min")).toBeVisible();
  expect(screen.queryByText("1 without an estimate")).toBeNull();
  rerender(frame(<PlanDayLoad plans={[plan]} goal={45} />));
  expect(meter).toHaveAttribute("aria-valuetext", "Planned 45 of 45 min");
  expect(meter.parentElement).not.toHaveClass("text-destructive");
  expect(meter.querySelector("svg")).toHaveAttribute("aria-hidden", "true");
  expect(screen.queryByText("0 without an estimate")).toBeNull();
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
  [text.moveDown, "onReorder", [moved, 1]],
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
  const recordButtonName = "Record Budget task on 2028-03-01 for 45 minutes";
  expect(screen.queryByRole("button", { name: recordButtonName })).not.toBeInTheDocument();
  open();
  fireEvent.click(screen.getByRole("menuitem", { name: tracking.start }));
  expect(hooks.start).toHaveBeenCalledWith({
    planId: plan.id,
    taskId: task.id,
    title: "Budget task",
  });
  open();
  fireEvent.click(screen.getByRole("menuitem", { name: tracking.recordAsTime }));
  const record = screen.getByRole("button", { name: recordButtonName });
  expect(record).toBeVisible();
  fireEvent.click(record);
  expect(hooks.record).toHaveBeenCalledExactlyOnceWith({
    kind: "create",
    title: "Budget task",
    date,
    planId: plan.id,
    taskId: task.id,
    startAt: "2028-03-01T10:00:00Z",
    durationMinutes: 45,
  });
  expect(screen.queryByRole("button", { name: /Record Budget task/ })).toBeNull();
});

it("links an unscheduled time entry to its past meeting", () => {
  const past = "2028-02-29";
  const meeting: TimePlan = {
    ...plan,
    kind: "meeting",
    plan_date: past,
    time_mode: "date_only",
    starts_at: null,
    task_id: null,
    duration_minutes: null,
    estimate_minutes: null,
  };
  const { open } = showMenu({}, { slot: { title: "Board review", plan: meeting, editable: true } });
  open();
  fireEvent.click(screen.getByRole("menuitem", { name: tracking.recordAsTime }));
  fireEvent.click(screen.getByRole("button", { name: `Record Board review on ${past}` }));
  expect(hooks.record).toHaveBeenCalledExactlyOnceWith({
    kind: "create",
    title: "Board review",
    date: past,
    planId: meeting.id,
    taskId: undefined,
    startAt: undefined,
    durationMinutes: undefined,
  });
  expect(screen.queryByRole("button", { name: /^Record Board review/ })).not.toBeInTheDocument();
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

it("starts time against the meeting slot without attaching a task", () => {
  const meeting = { ...plan, kind: "meeting", task_id: null } as TimePlan;
  const { open } = showMenu({}, { slot: { title: "Budget task", plan: meeting, editable: true } });
  open();
  fireEvent.click(screen.getByRole("menuitem", { name: tracking.start }));
  expect(hooks.start).toHaveBeenCalledExactlyOnceWith({
    planId: meeting.id,
    taskId: undefined,
    title: "Budget task",
  });
  expect(screen.queryByRole("menu")).not.toBeInTheDocument();
});

it.each([
  ["past day across the date line", { time_zone: "Pacific/Kiritimati" }, true],
  ["completed past day", { plan_date: "2028-02-29", completed_at: date }, true],
  ["current date-only slot", { plan_date: date }, false],
  ["timed slot ending now", { starts_at: "2028-03-01T11:15:00Z" }, false],
] as const)("shows retroactive entry only after a slot ends (%s)", (_label, patch, record) => {
  const { open } = showMenu({
    time_mode: "starts_at" in patch ? "timed" : "date_only",
    starts_at: null,
    ...patch,
  });
  open();
  const entry = screen.queryByRole("menuitem", { name: tracking.recordAsTime });
  const start = screen.queryByRole("menuitem", { name: tracking.start });
  if (record) expect(entry).toBeVisible();
  else expect(entry).not.toBeInTheDocument();
  if ("completed_at" in patch) expect(start).not.toBeInTheDocument();
  else expect(start).toBeVisible();
});

it.each([
  [
    "active meeting",
    { kind: "meeting" },
    undefined,
    [repeats.repeat, text.completeMeeting, text.cancelSlot],
  ],
  ["completed meeting", { kind: "meeting", completed_at: date }, undefined, [text.reopenSlot]],
  ["canceled meeting", { kind: "meeting", canceled_at: date }, undefined, [text.reopenSlot]],
  [
    "calendar event",
    { kind: "meeting", source: "calendar" },
    undefined,
    [text.completeMeeting, text.cancelSlot],
  ],
  ["active task", {}, task, [repeats.repeat, text.completeTask, text.cancelSlot]],
  ["unavailable task", {}, undefined, [repeats.repeat, text.cancelSlot]],
  [
    "active slot for a completed task",
    {},
    { ...task, completed_at: date },
    [repeats.repeat, text.cancelSlot],
  ],
  [
    "active slot for a canceled task",
    {},
    { ...task, canceled_at: date },
    [repeats.repeat, text.cancelSlot],
  ],
  ["completed task", { completed_at: date }, task, []],
  ["canceled task", { canceled_at: date }, task, [text.reopenSlot]],
  ["completed underlying task", { canceled_at: date }, { ...task, completed_at: date }, []],
  ["canceled underlying task", { canceled_at: date }, { ...task, canceled_at: date }, []],
] as const)("offers the applicable actions for %s", (_label, patch, taskRecord, expected) => {
  hooks.tracking.mockReturnValue(undefined);
  const currentPlan = { ...plan, task_id: taskRecord?.id ?? null, ...patch };
  const { open } = showMenu(patch, {
    onReorder: undefined,
    slot: { plan: currentPlan, task: taskRecord, title: "Budget task", editable: true },
  });
  open();
  expect(screen.getAllByRole("menuitem").map((item) => item.textContent)).toEqual([
    text.edit,
    text.move,
    text.nextWeek,
    ...expected,
    text.removeSlot,
  ]);
});

it.each([
  [text.completeMeeting, { kind: "meeting" }, "complete"],
  [text.cancelSlot, {}, "cancel"],
  [text.reopenSlot, { canceled_at: date }, "reopen"],
  [text.removeSlot, {}, "trash"],
] as const)("dispatches %s from the meeting or task action menu", (name, patch, command) => {
  const { open, onAction, slot } = showMenu(patch);
  open();
  fireEvent.click(screen.getByRole("menuitem", { name }));
  expect(onAction).toHaveBeenCalledExactlyOnceWith(slot.plan, command);
  expect(screen.queryByRole("menu")).not.toBeInTheDocument();
});

it("creates a repeat from an unfinished task", () => {
  const { open, onRepeat, slot } = showMenu();
  open();
  fireEvent.click(screen.getByRole("menuitem", { name: repeats.repeat }));
  expect(onRepeat).toHaveBeenCalledExactlyOnceWith({ date, plan: slot.plan, task });
});

it("uses the scheduled date when a recurring slot has no separate occurrence date", () => {
  const { open, onRepeat, slot } = showMenu({ series_id: "series", occurrence_date: null });
  open();
  fireEvent.click(screen.getByRole("menuitem", { name: repeats.editFuture }));
  expect(onRepeat).toHaveBeenCalledExactlyOnceWith({ date, plan: slot.plan });
  expect(screen.queryByRole("menu")).not.toBeInTheDocument();
});

it("allows read-only calendar details without offering edits, tracking, or recurrence", () => {
  const currentPlan: TimePlan = {
    ...plan,
    source: "calendar",
    calendar: {
      link_id: "link",
      calendar_id: "calendar",
      state: "synced",
      can_write: false,
      visible_in_view: true,
    },
  };
  const slot = { plan: currentPlan, title: "Budget task", editable: false, task };
  const { open, onOpen } = showMenu({}, { slot });
  open();
  const details = screen.getByRole("menuitem", { name: messages.time.googleCalendar.slotDetails });
  expect(screen.getAllByRole("menuitem")).toEqual([details]);
  fireEvent.click(details);
  expect(onOpen).toHaveBeenCalledExactlyOnceWith({ date, plan: currentPlan });
});

it("suppresses a menu without actions and disables its trigger while saving", () => {
  hooks.tracking.mockReturnValue(undefined);
  const slot = { plan, title: "Budget task", editable: true };
  const { rerender } = render(frame(<PlanSlotMenu slot={slot} />));
  expect(screen.queryByRole("button")).not.toBeInTheDocument();
  rerender(frame(<PlanSlotMenu slot={slot} onReorder={vi.fn()} pending />));
  expect(screen.getByRole("button", { name: "Actions for Budget task" })).toBeDisabled();
  rerender(frame(<PlanSlotMenu slot={slot} onReorder={vi.fn()} />));
  const actions = screen.getByRole("button", { name: "Actions for Budget task" });
  expect(actions).toBeEnabled();
  fireEvent.keyDown(actions, { key: "Enter" });
  expect(screen.getAllByRole("menuitem").map((item) => item.textContent)).toEqual([
    text.moveUp,
    text.moveDown,
  ]);
});

it.each([
  ["onOpen", [text.edit, text.move, text.nextWeek]],
  ["onRepeat", [repeats.repeat]],
  ["onAction", [text.cancelSlot, text.removeSlot]],
  ["onCompleteTask", [text.completeTask]],
] as const)("shows the menu when %s is the only available slot control", (control, actions) => {
  hooks.tracking.mockReturnValue(undefined);
  const slot = { plan, title: "Budget task", editable: true, task };
  render(frame(<PlanSlotMenu slot={slot} {...{ [control]: vi.fn() }} />));
  fireEvent.keyDown(screen.getByRole("button", { name: "Actions for Budget task" }), {
    key: "Enter",
  });
  expect(screen.getAllByRole("menuitem").map((item) => item.textContent)).toEqual(actions);
});

it.each([
  ["a later appointment", { starts_at: "2028-03-01T13:00:00Z" }, tracking.start],
  ["a completed appointment", { completed_at: date }, tracking.recordAsTime],
] as const)("offers a tracking-only menu for %s", (_label, patch, action) => {
  const slot = { plan: { ...plan, ...patch }, title: "Budget task", editable: true };
  render(frame(<PlanSlotMenu slot={slot} />));
  fireEvent.keyDown(screen.getByRole("button", { name: "Actions for Budget task" }), {
    key: "Enter",
  });
  expect(screen.getAllByRole("menuitem").map((item) => item.textContent)).toEqual([action]);
});

it("keeps day-list details readable and routes only accessible rows to the editor", () => {
  hooks.tracking.mockReturnValue(undefined);
  const onOpen = vi.fn();
  const onDragStart = vi.fn();
  const native: PlanSlot = {
    plan: {
      ...plan,
      time_zone: "America/New_York",
      location: "Library",
      notes: "Bring the latest figures",
    },
    title: "Budget review",
    identifier: "HOME-42",
    projectName: "Budget",
    teamName: "Home",
    color: 2,
    editable: true,
  };
  const linked: PlanSlot = {
    plan: {
      ...plan,
      id: "linked",
      starts_at: null,
      duration_minutes: null,
      time_mode: "all_day",
      source: "calendar",
      canceled_at: date,
      calendar: {
        link_id: "link",
        calendar_id: "calendar",
        state: "synced",
        can_write: false,
        visible_in_view: true,
      },
    },
    title: "Linked appointment",
    editable: false,
  };
  const locked: PlanSlot = {
    plan: { ...plan, id: "locked", duration_minutes: null, canceled_at: date },
    editable: false,
  };
  const slots = [native, linked, locked];
  const { rerender } = render(
    frame(<PlanDayList slots={slots} showNotes onOpen={onOpen} onDragStart={onDragStart} />),
  );
  const [nativeRow, calendarRow, lockedRow] = screen.getAllByRole("listitem");
  const nativeDetails = within(nativeRow);
  expect(nativeDetails.getByText("05:00–05:45")).toBeVisible();
  expect(nativeDetails.getByText("HOME-42 · Budget · Home · Library · 45 min")).toBeVisible();
  expect(nativeDetails.getByText("Bring the latest figures")).toBeVisible();
  expect(nativeRow).toHaveClass("border-l-amber-600");
  expect(nativeRow).toHaveAttribute("draggable", "true");
  fireEvent.dragStart(nativeRow);
  expect(onDragStart).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ type: "dragstart" }),
    native,
  );
  const budgetReview = nativeDetails.getByRole("button", { name: "Budget review" });
  expect(budgetReview).not.toHaveClass("line-through");
  fireEvent.click(budgetReview);
  expect(onOpen).toHaveBeenLastCalledWith({ date, plan: native.plan });
  const calendarDetails = within(calendarRow);
  const appointment = calendarDetails.getByRole("button", { name: "Linked appointment" });
  expect(appointment).toHaveClass("line-through");
  expect(calendarRow).toHaveClass("border-l-teal-600");
  expect(calendarRow).toHaveAttribute("draggable", "false");
  expect(calendarDetails.getByText("All day")).toBeVisible();
  expect(calendarDetails.getByText("Google Calendar · Synced")).toBeVisible();
  expect(calendarDetails.getByText("Canceled")).toBeVisible();
  fireEvent.click(appointment);
  expect(onOpen).toHaveBeenLastCalledWith({ date, plan: linked.plan });
  expect(within(lockedRow).getByText("Task slot")).toHaveClass("line-through");
  expect(within(lockedRow).getByText("No time")).toBeVisible();
  expect(within(lockedRow).queryByRole("button")).not.toBeInTheDocument();

  rerender(frame(<PlanDayList slots={slots} pending onOpen={onOpen} onDragStart={onDragStart} />));
  expect(nativeRow).toHaveAttribute("draggable", "false");
  expect(nativeDetails.queryByText("Bring the latest figures")).not.toBeInTheDocument();
  rerender(frame(<PlanDayList slots={slots} showNotes />));
  expect(nativeRow).toHaveAttribute("draggable", "false");
  expect(nativeDetails.queryByRole("button")).not.toBeInTheDocument();
  expect(nativeDetails.getByText("Budget review")).not.toHaveClass("line-through");
  expect(nativeDetails.getByText("Bring the latest figures")).toBeVisible();
  expect(calendarDetails.queryByRole("button")).not.toBeInTheDocument();
});

it("keeps day-list text readable when a drag bubbles without an enabled slot mover", () => {
  hooks.tracking.mockReturnValue(undefined);
  const slot = { plan, title: "Budget task", editable: true };
  render(frame(<PlanDayList slots={[slot]} />));
  const title = screen.getByText("Budget task");
  expect(screen.getByRole("listitem")).toHaveAttribute("draggable", "false");
  const errors = vi.fn();
  window.addEventListener("error", errors);
  try {
    fireEvent.dragStart(title);
    expect(errors).not.toHaveBeenCalled();
    expect(title).toBeVisible();
  } finally {
    window.removeEventListener("error", errors);
  }
});

it("keeps compact days readable with distinct timing, paths, actions, and privacy", () => {
  hooks.tracking.mockReturnValue(undefined);
  const onOpen = vi.fn();
  const onDragStart = vi.fn();
  const calendar = {
    link_id: "link",
    calendar_id: "calendar",
    state: "synced",
    can_write: false,
    visible_in_view: true,
  } as const;
  const slots: PlanSlot[] = [
    {
      plan: { ...plan, duration_minutes: 75, priority_override: 4, calendar },
      title: "Budget review",
      projectName: "Finance",
      directionName: "Quarterly",
      editable: true,
      task: { ...task, priority: 2 },
    },
    {
      plan: {
        ...plan,
        id: "undated",
        time_mode: "date_only",
        starts_at: null,
        duration_minutes: null,
      },
      title: "Unestimated work",
      editable: false,
      task: { ...task, priority: 2 },
    },
    {
      plan: {
        ...plan,
        id: "calendar",
        kind: "meeting",
        task_id: null,
        time_mode: "all_day",
        starts_at: null,
        duration_minutes: null,
        source: "calendar",
        location: "Library",
        canceled_at: date,
        calendar,
      },
      title: "Read-only meeting",
      editable: false,
    },
    {
      plan: { ...plan, id: "busy", source: "calendar", calendarMasked: true },
      title: "Busy",
      editable: false,
    },
  ];
  const list = (pending = false) =>
    frame(
      <PlanDayList
        slots={slots}
        compact
        highlightId={plan.id}
        pending={pending}
        onOpen={onOpen}
        onDragStart={onDragStart}
      />,
    );
  const { rerender } = render(list());
  const [work, unknown, meeting, busy] = screen.getAllByRole("listitem");
  const planned = within(work);
  expect(work).toHaveClass("bg-teal-50");
  expect(work).toHaveAttribute("draggable", "true");
  expect(planned.getByText("10:00–11:15")).toBeVisible();
  expect(planned.getByText("Finance / Quarterly")).toHaveClass("text-muted-foreground");
  expect(planned.getByText("1 hr 15 min")).toBeVisible();
  expect(planned.getByRole("img", { name: "Priority 4" })).toBeVisible();
  expect(planned.getByRole("img", { name: text.openSlot })).toBeVisible();
  expect(planned.getByRole("button", { name: "Budget review" })).not.toHaveClass("line-through");
  expect(planned.queryByText(/Google Calendar/)).not.toBeInTheDocument();
  fireEvent.dragStart(work);
  expect(onDragStart).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ type: "dragstart" }),
    slots[0],
  );

  expect(unknown).not.toHaveClass("bg-teal-50");
  expect(unknown).toHaveAttribute("draggable", "false");
  expect(within(unknown).getByText(text.onThisDay)).toBeVisible();
  expect(within(unknown).getByText(text.noProject)).toBeVisible();
  expect(within(unknown).getByText("—")).toBeVisible();
  expect(within(unknown).getByRole("img", { name: "Priority 2" })).toBeVisible();
  expect(within(unknown).queryByRole("button")).not.toBeInTheDocument();

  const appointment = within(meeting);
  const title = appointment.getByRole("button", { name: "Read-only meeting" });
  expect(title).toHaveClass("line-through");
  expect(appointment.getByRole("img", { name: text.canceled })).toBeVisible();
  expect(appointment.getByText("All day")).toBeVisible();
  expect(appointment.getByText("Library")).toBeVisible();
  expect(appointment.getByText("Google Calendar · Synced").querySelector("svg")).toBeNull();
  expect(appointment.queryByRole("img", { name: /priority/i })).not.toBeInTheDocument();
  fireEvent.click(title);
  expect(onOpen).toHaveBeenCalledExactlyOnceWith({ date, plan: slots[2].plan });
  expect(busy).toHaveTextContent("10:00–10:45Busy");
  expect(within(busy).queryByRole("button")).not.toBeInTheDocument();
  expect(within(busy).queryByRole("img")).not.toBeInTheDocument();

  rerender(list(true));
  expect(work).toHaveAttribute("draggable", "false");
  rerender(frame(<PlanDayList slots={[slots[0]]} compact />));
  expect(screen.getByRole("listitem")).toHaveAttribute("draggable", "false");
  expect(screen.getByText("Budget review")).toBeVisible();
  expect(screen.queryByRole("button", { name: "Budget review" })).not.toBeInTheDocument();
  fireEvent.dragStart(screen.getByRole("listitem"));
  expect(onDragStart).toHaveBeenCalledOnce();
});

it.each([
  { reason: "tracking unavailable", canUse: false },
  { reason: "tracking hidden", show: false },
  { reason: "timer data loading", query: { data: undefined } },
  { reason: "teammate's slot", memberId: "peer" },
  { reason: "completed", patch: { completed_at: date }, status: text.done },
  { reason: "canceled", patch: { canceled_at: date }, status: text.canceled },
  { reason: "deleted", patch: { deleted_at: date } },
  { reason: "masked", patch: { calendarMasked: true }, masked: true },
])("does not offer a compact timer when $reason", ({ patch, status, masked, ...overrides }) => {
  hooks.tracking.mockReturnValue({
    canUse: true,
    show: true,
    memberId: plan.member_id,
    query: { data: { state: null, sessions: [] } },
    ...overrides,
  });
  const slot = { plan: { ...plan, ...patch }, title: "Budget task", editable: false };
  render(frame(<PlanDayList slots={[slot]} compact />));
  expect(screen.getByText("Budget task")).toBeVisible();
  if (!masked) expect(screen.getByRole("img", { name: status ?? text.openSlot })).toBeVisible();
  expect(screen.queryByRole("button", { name: /start|pause|resume/i })).not.toBeInTheDocument();
});

it("targets the exact compact slot when starting, pausing, or resuming tracking", () => {
  const run = vi.fn();
  const toggle = vi.fn();
  const onDragStart = vi.fn();
  const onOpen = vi.fn();
  const main = { plan, task, title: "Budget work", editable: true };
  const other = { ...main, plan: { ...plan, id: "another" }, title: "Follow-up" };
  const ended = { ...other, task: { ...task, canceled_at: date } };
  const finishedSession = { plan_id: other.plan.id, finished_at: date };
  const runningSession = { plan_id: plan.id, finished_at: null };
  function display(status?: "running" | "paused", pending = false) {
    hooks.tracking.mockReturnValue({
      canUse: true,
      show: true,
      memberId: plan.member_id,
      query: {
        data: { state: status ? { status } : null, sessions: [runningSession, finishedSession] },
      },
      run,
      toggle,
      openStart: hooks.start,
      pending,
    });
    return frame(
      <PlanDayList
        slots={[main, status ? other : ended]}
        compact
        onDragStart={onDragStart}
        onOpen={onOpen}
      />,
    );
  }
  const { rerender } = render(display());
  const [mainSlot, otherSlot] = screen.getAllByRole("listitem");
  const first = within(mainSlot);
  const second = within(otherSlot);
  fireEvent.click(first.getByRole("button", { name: tracking.start }));
  expect(run).toHaveBeenCalledExactlyOnceWith({
    type: "start",
    plan_id: plan.id,
    task_id: task.id,
    title: main.title,
  });
  fireEvent.click(second.getByRole("button", { name: tracking.start }));
  const otherTarget = { planId: other.plan.id, taskId: task.id, title: other.title };
  expect(hooks.start).toHaveBeenCalledExactlyOnceWith(otherTarget);

  rerender(display("running"));
  expect(mainSlot).toHaveClass("bg-teal-50");
  expect(mainSlot).toHaveAttribute("draggable", "false");
  expect(otherSlot).not.toHaveClass("bg-teal-50");
  expect(otherSlot).toHaveAttribute("draggable", "true");
  fireEvent.click(first.getByRole("button", { name: tracking.pause }));
  expect(toggle).toHaveBeenCalledOnce();
  fireEvent.click(second.getByRole("button", { name: tracking.start }));
  expect(hooks.start).toHaveBeenNthCalledWith(2, otherTarget);
  fireEvent.keyDown(first.getByRole("button", { name: "Actions for Budget work" }), {
    key: "Enter",
  });
  expect(screen.getByRole("menuitem", { name: text.edit })).toBeVisible();
  expect(screen.queryByRole("menuitem", { name: text.move })).not.toBeInTheDocument();
  fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" });

  rerender(display("paused", true));
  expect(first.getByRole("button", { name: tracking.resume })).toBeDisabled();
  rerender(display("paused"));
  fireEvent.click(first.getByRole("button", { name: tracking.resume }));
  expect(toggle).toHaveBeenCalledTimes(2);
  expect(run).toHaveBeenCalledOnce();
});

it("starts an idle timer on a compact meeting without an associated task", () => {
  const run = vi.fn();
  hooks.tracking.mockReturnValue({
    canUse: true,
    show: true,
    memberId: plan.member_id,
    query: { data: { state: null, sessions: [] } },
    run,
  });
  const meeting = { ...plan, kind: "meeting" as const, task_id: null };
  render(
    frame(
      <PlanDayList slots={[{ plan: meeting, title: "Budget meeting", editable: true }]} compact />,
    ),
  );
  expect(screen.getByText("Budget meeting")).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: tracking.start, exact: true }));
  expect(run).toHaveBeenCalledExactlyOnceWith({
    type: "start",
    plan_id: meeting.id,
    task_id: null,
    title: "Budget meeting",
  });
});

it("hides agenda calendar icons while retaining meeting and completion marks", () => {
  hooks.tracking.mockReturnValue(undefined);
  const untimed = { starts_at: null, duration_minutes: null, time_mode: "date_only" } as const;
  const slots: PlanSlot[] = [
    { title: "Timed task", editable: false, plan },
    {
      title: "Unscheduled calendar task",
      editable: false,
      plan: { ...plan, ...untimed, id: "calendar-task", source: "calendar" },
    },
    {
      title: "Meeting",
      editable: false,
      plan: { ...plan, ...untimed, id: "meeting", kind: "meeting", task_id: null },
    },
    {
      title: "Completed meeting",
      editable: false,
      plan: {
        ...plan,
        ...untimed,
        id: "completed",
        kind: "meeting",
        task_id: null,
        completed_at: date,
      },
    },
  ];
  const { rerender } = render(frame(<PlanDayList slots={slots} />));
  const row = (title: string) => screen.getByText(title, { exact: true }).closest("li")!;
  expect(row("Timed task").querySelector("svg.lucide-calendar-clock")).toHaveAttribute(
    "aria-hidden",
    "true",
  );
  expect(
    row("Unscheduled calendar task").querySelector("svg.lucide-calendar-days"),
  ).toHaveAttribute("aria-hidden", "true");
  expect(row("Unscheduled calendar task").querySelector("svg.lucide-calendar-clock")).toBeNull();
  expect(within(row("Unscheduled calendar task")).getByText("No time")).toBeVisible();
  rerender(frame(<PlanDayList slots={slots} hideCalendarIcons />));
  expect(row("Timed task").querySelector("svg")).toBeNull();
  expect(row("Unscheduled calendar task").querySelector("svg")).toBeNull();
  expect(within(row("Unscheduled calendar task")).getByText("Google Calendar")).toBeVisible();
  expect(row("Meeting").querySelector("svg.lucide-users-round")).toHaveAttribute(
    "aria-hidden",
    "true",
  );
  expect(row("Completed meeting").querySelector("svg.lucide-circle-check")).toHaveAttribute(
    "aria-hidden",
    "true",
  );
  expect(within(row("Completed meeting")).getByText("Done")).toBeVisible();
});
