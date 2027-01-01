import React from "react";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { describe, expect, it, vi } from "vitest";
import type { TimePlan } from "@/hooks/use-time-plans";
import type { TimeTask } from "@/hooks/use-time-tasks";
import type { TimeWorkspace } from "@/hooks/use-time-workspace";
import messages from "@/messages/en.json";
import {
  nearestTaskPlans,
  TaskListToday,
  TaskRowActual,
  TaskRowSchedule,
  TaskRowTimer,
  TaskTimingProvider,
} from "./task-timing";

const hooks = vi.hoisted(() => ({ plans: vi.fn(), timer: vi.fn(), work: vi.fn() }));
vi.mock("@/hooks/use-time-plans", () => ({ useTimePlans: hooks.plans }));
vi.mock("./tracking-timer", () => ({ useTrackingTimer: hooks.timer }));
vi.mock("./tracking-today", () => ({ useTrackingToday: hooks.work }));

const data = {
  workspace: { id: "family", time_zone: "UTC" },
  me: { id: "member" },
  settings: { time_zone: null },
} as TimeWorkspace;
const task = { id: "task-1", title: "Gather props" } as TimeTask;
const day = new Date().toISOString().slice(0, 10);
const slot = (id: string, start: string, patch: Partial<TimePlan> = {}) =>
  ({
    id,
    task_id: task.id,
    plan_date: day,
    starts_at: `${day}T${start}:00Z`,
    duration_minutes: 45,
    time_zone: "UTC",
    time_mode: "timed",
    sort_order: 0,
    ...patch,
  }) as TimePlan;
const work = (taskId: string | null, from: number, to: number) => ({
  from,
  to,
  record: { source: "manual", session: { task_id: taskId } },
});

function show() {
  render(
    <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
      <TaskTimingProvider data={data}>
        <TaskListToday />
        <TaskRowSchedule task={task} />
        <TaskRowTimer task={task} writable closed={false} />
        <TaskRowActual task={task} />
      </TaskTimingProvider>
    </NextIntlClientProvider>,
  );
}

describe("Shared task timing", () => {
  it("chooses the nearest slot, resolving equal distances by start, order and ID", () => {
    const past = slot("past", "08:00");
    const pastFirst = slot("past-first", "08:00", { sort_order: -1 });
    const future = slot("future", "10:00");
    const dateOnly = slot("date-only", "00:00", { starts_at: null, time_mode: "date_only" });
    expect(
      nearestTaskPlans([future, dateOnly, past, pastFirst], Date.parse(`${day}T09:00:00Z`)).map(
        ({ id }) => id,
      ),
    ).toEqual(["past-first", "past", "future", "date-only"]);
  });

  it("opens the slot list independently from the timer choice and excludes hidden slots", () => {
    const run = vi.fn();
    const open = vi.fn();
    hooks.plans.mockReturnValue({
      data: [
        slot("a", "10:00"),
        slot("b", "12:00"),
        slot("hidden", "14:00", { hidden_by_series: true }),
      ],
    });
    hooks.timer.mockReturnValue({
      show: true,
      query: { data: { state: null, sessions: [] } },
      open,
      run,
    });
    hooks.work.mockReturnValue({ query: { isSuccess: true }, slices: [], now: 0 });
    show();

    fireEvent.click(
      screen.getByRole("button", {
        name: `${messages.time.taskWeek.plannedSlots} · ${task.title}`,
      }),
    );
    const slots = screen.getByRole("dialog", { name: messages.time.taskWeek.plannedSlots });
    expect(within(slots).getAllByRole("listitem")).toHaveLength(2);
    expect(open).not.toHaveBeenCalled();
    fireEvent.keyDown(slots, { key: "Escape" });

    fireEvent.click(
      screen.getByRole("button", { name: `${messages.time.tracking.start} · ${task.title}` }),
    );
    expect(open).toHaveBeenCalledExactlyOnceWith({
      kind: "picker",
      mode: "start",
      target: { taskId: task.id },
    });
    expect(run).not.toHaveBeenCalled();
  });

  it("merges overlapping work in the row and includes unassigned work in Today", () => {
    hooks.plans.mockReturnValue({ data: [] });
    hooks.timer.mockReturnValue({ show: true, query: { data: { state: null, sessions: [] } } });
    hooks.work.mockReturnValue({
      query: { isSuccess: true },
      now: 3_600_000,
      slices: [
        work(task.id, 0, 1_200_000),
        work(task.id, 600_000, 1_800_000),
        work(null, 1_200_000, 2_400_000),
      ],
    });
    show();
    expect(screen.getByText("30 min")).toBeVisible();
    expect(screen.getByText("40 min")).toBeVisible();
  });

  it("displays today's recorded work and handles pending or unavailable records", () => {
    const now = 25 * 60_000;
    const slices = [work(null, 0, now)];
    const tree = () => (
      <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
        <TaskTimingProvider data={data}>
          <TaskListToday />
        </TaskTimingProvider>
      </NextIntlClientProvider>
    );
    hooks.plans.mockReturnValue({ data: [] });
    hooks.timer.mockReturnValue({ show: true, query: {} });
    hooks.work.mockReturnValue({ query: { isPending: true }, slices: [], now });
    const { rerender } = render(tree());
    expect(screen.getByText(/^Today\s*Loading/)).toBeVisible();
    expect(hooks.work).toHaveBeenLastCalledWith(data.workspace.id, data.me.id, day, 30_000);

    hooks.work.mockReturnValue({ query: { isError: true }, slices, now });
    rerender(tree());
    expect(screen.getByText(messages.time.tracking.recordUnavailable)).toBeVisible();

    hooks.work.mockReturnValue({ query: { isSuccess: true }, slices, now });
    rerender(tree());
    expect(screen.getByText("25 min")).toBeVisible();
    expect(screen.queryByText(messages.time.tracking.recordUnavailable)).not.toBeInTheDocument();
  });
});
