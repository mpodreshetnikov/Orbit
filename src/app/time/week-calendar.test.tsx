import React, { useState } from "react";
import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { expect, it, vi } from "vitest";
import type { TimePlan } from "@/hooks/use-time-plans";
import messages from "@/messages/en.json";
import russian from "@/messages/ru.json";
import { WeekCalendarDate } from "./week-calendar-date";
import { CalendarAgenda, CalendarMonth } from "./week-calendar";
import { calendarDates } from "./week-calendar-model";
import type { PlanSlot } from "./week-plan-model";

const today = "2028-02-28";
const tomorrow = "2028-02-29";
const slot = {
  plan: {
    id: "planned",
    plan_date: tomorrow,
    time_mode: "date_only",
    kind: "task",
    estimate_minutes: 300,
    time_zone: "UTC",
  } as TimePlan,
  title: "Prepare quarterly review",
  editable: true,
};

function StatefulAgenda(
  props: Omit<React.ComponentProps<typeof CalendarAgenda>, "expanded" | "setExpanded">,
) {
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  return (
    <CalendarAgenda
      {...props}
      expanded={expanded}
      setExpanded={(date, open) => setExpanded((previous) => ({ ...previous, [date]: open }))}
    />
  );
}

it("selects a date in the phone month and exposes the slot and its actual planned load", () => {
  const openDay = vi.fn();
  function Month() {
    const [selected, select] = useState(today);
    return (
      <CalendarMonth
        dates={calendarDates("month", selected)}
        selected={selected}
        today={today}
        slots={[slot]}
        goal={240}
        select={select}
        onDrop={vi.fn()}
        controls={{}}
        narrow
        hideWeekends={false}
        openDay={openDay}
      />
    );
  }
  render(
    <NextIntlClientProvider locale="en" timeZone="UTC" messages={messages}>
      <Month />
    </NextIntlClientProvider>,
  );
  const month = within(screen.getByRole("region", { name: "Month calendar" }));
  const todayButton = month.getByRole("button", { name: "Monday, February 28, 2028" });
  const leapDay = month.getByRole("button", { name: "Tuesday, February 29, 2028" });
  expect(todayButton).toHaveAttribute("aria-current", "date");
  expect(todayButton).toHaveAttribute("aria-pressed", "true");
  expect(leapDay).toHaveAttribute("aria-pressed", "false");
  fireEvent.click(leapDay);
  expect(leapDay).toHaveAttribute("aria-pressed", "true");
  expect(leapDay).not.toHaveAttribute("aria-current");
  expect(todayButton).toHaveAttribute("aria-pressed", "false");
  expect(month.queryByRole("button", { name: slot.title })).not.toBeInTheDocument();
  expect(screen.getByText("Planned 300 of 240 min")).toBeVisible();
  expect(
    within(screen.getByRole("list", { name: "Day plan" })).getByText("Prepare quarterly review"),
  ).toBeVisible();
  expect(openDay).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText("Open day"));
  expect(openDay).toHaveBeenLastCalledWith(tomorrow);
});

it("orders loaded agenda days and expands today and future days by default", async () => {
  const older = { ...slot, plan: { ...slot.plan, plan_date: "2028-02-22" } };
  const later = {
    ...slot,
    title: "Following week review",
    plan: { ...slot.plan, id: "later", plan_date: "2028-03-07" },
  };
  render(
    <NextIntlClientProvider locale="en" timeZone="UTC" messages={messages}>
      <StatefulAgenda
        dates={calendarDates("list", today)}
        selected={today}
        today={today}
        slots={[later, older]}
        select={vi.fn()}
        onDrop={vi.fn()}
        controls={{}}
        visibleRange={{ from: older.plan.plan_date, to: later.plan.plan_date }}
      />
    </NextIntlClientProvider>,
  );
  const heading = screen.getByRole("button", { name: "Tuesday, February 22" });
  const following = screen.getByRole("button", { name: "Tuesday, March 7" });
  const ordered = screen.getAllByRole("heading", { level: 3 });
  expect(ordered).toHaveLength(9);
  expect(ordered[0]).toContainElement(heading);
  expect(ordered.at(-1)).toContainElement(following);
  expect(heading).toHaveAttribute("aria-expanded", "false");
  expect(following).toHaveAttribute("aria-expanded", "true");
  await userEvent.click(heading);
  expect(screen.getByText("Prepare quarterly review")).toBeVisible();
  await userEvent.click(following);
  expect(screen.queryByText("Following week review")).not.toBeInTheDocument();
});

it("opens a Russian date picker and keeps the selected civil day in ISO form", () => {
  const choose = vi.fn();
  render(
    <NextIntlClientProvider locale="ru" timeZone="UTC" messages={russian}>
      <WeekCalendarDate date={today} choose={choose} />
    </NextIntlClientProvider>,
  );
  fireEvent.click(screen.getByRole("button", { name: /Выбрать дату в календаре/ }));
  const picker = within(screen.getByRole("dialog", { name: "Выбрать дату в календаре" }));
  expect(picker.getByText(/февраль 2028/i)).toBeVisible();
  fireEvent.click(picker.getByRole("button", { name: /29 февраля 2028/ }));
  expect(choose).toHaveBeenLastCalledWith(tomorrow);
});

it("shows a read-only imported all-day slot on a later day without making it draggable", async () => {
  const open = vi.fn();
  const imported = {
    ...slot,
    title: "Out of office",
    editable: false,
    plan: {
      ...slot.plan,
      plan_date: today,
      kind: "meeting",
      source: "calendar",
      time_mode: "all_day",
      span_days: 2,
      calendar: {
        link_id: "linked",
        calendar_id: "google",
        state: "read_only",
        can_write: false,
        visible_in_view: true,
      },
    },
  };
  render(
    <NextIntlClientProvider locale="en" timeZone="UTC" messages={messages}>
      <CalendarMonth
        dates={calendarDates("month", today)}
        selected={tomorrow}
        today={today}
        slots={[imported]}
        select={vi.fn()}
        onDrop={vi.fn()}
        controls={{ onOpen: open, onDragStart: vi.fn() }}
        narrow
        hideWeekends={false}
        openDay={vi.fn()}
      />
    </NextIntlClientProvider>,
  );
  const month = within(screen.getByRole("region", { name: "Month calendar" }));
  const cards = month.getAllByRole("button", { name: "Out of office" });
  expect(cards).toHaveLength(2);
  for (const card of cards) expect(card).toHaveAttribute("draggable", "false");
  const day = within(screen.getByRole("list", { name: "Day plan" }));
  expect(day.getByText("Google Calendar · Read only")).toBeVisible();
  const event = day.getByRole("button", { name: "Out of office" });
  expect(event.closest("li")).toHaveAttribute("draggable", "false");
  await userEvent.click(event);
  expect(open).toHaveBeenCalledWith({ date: today, plan: imported.plan });
});

it("shows a native all-day plan that starts before the displayed month range", () => {
  const native = {
    ...slot,
    title: "Spring break",
    plan: {
      ...slot.plan,
      source: "native",
      time_mode: "all_day",
      plan_date: "2028-03-26",
      span_days: 10,
    },
  } satisfies PlanSlot;
  const lastDay = "2028-04-04";
  function Month() {
    const [selected, select] = useState(lastDay);
    return (
      <CalendarMonth
        dates={calendarDates("month", lastDay)}
        selected={selected}
        today={lastDay}
        slots={[native]}
        select={select}
        onDrop={vi.fn()}
        controls={{}}
        narrow
        hideWeekends={false}
        openDay={vi.fn()}
      />
    );
  }
  render(
    <NextIntlClientProvider locale="en" timeZone="UTC" messages={messages}>
      <Month />
    </NextIntlClientProvider>,
  );

  const day = () => within(screen.getByRole("region", { name: "Day plan" }));
  expect(day().getByText("Spring break")).toBeVisible();
  fireEvent.click(screen.getByLabelText("Wednesday, April 5, 2028"));
  expect(day().getByText("No slots planned for this day.")).toBeVisible();
});

it("keeps the time visible and exposes the calendar source without an icon on month grid cards", () => {
  const imported = {
    ...slot,
    title: "Quarterly review with the operations team",
    editable: false,
    plan: {
      ...slot.plan,
      source: "calendar",
      time_mode: "timed",
      starts_at: `${tomorrow}T09:10:00Z`,
      duration_minutes: 30,
      calendar: {
        link_id: "linked",
        calendar_id: "google",
        state: "read_only",
        can_write: false,
        visible_in_view: true,
      },
    },
  } satisfies PlanSlot;
  render(
    <NextIntlClientProvider locale="en" timeZone="UTC" messages={messages}>
      <CalendarMonth
        dates={calendarDates("month", today)}
        selected={today}
        today={today}
        slots={[imported]}
        select={vi.fn()}
        onDrop={vi.fn()}
        controls={{ onOpen: vi.fn() }}
        narrow={false}
        hideWeekends={false}
        openDay={vi.fn()}
      />
    </NextIntlClientProvider>,
  );
  const month = within(screen.getByRole("region", { name: "Month calendar" }));
  const event = month.getByRole("button", { name: imported.title });
  expect(within(event).getByText("09:10–09:40")).toBeVisible();
  expect(event).toHaveAccessibleDescription("09:10–09:40 · Google Calendar · Read only");
  expect(within(event).queryByRole("img", { name: /Google Calendar/ })).not.toBeInTheDocument();
});

it("keeps desktop navigation, weekend filters and drag targets scoped to the right day", () => {
  const past = "2028-02-25";
  const openDay = vi.fn();
  const openSlot = vi.fn();
  const onDrop = vi.fn();
  const onDragStart = vi.fn();
  const select = vi.fn();
  const overdue = { ...slot, plan: { ...slot.plan, plan_date: past, estimate_minutes: 300 } };
  const extended = {
    ...slot,
    title: "Long review",
    plan: { ...slot.plan, id: "long", plan_date: today, estimate_minutes: 6000 },
  };
  const fullGoal = {
    ...slot,
    title: "Daily goal",
    plan: { ...slot.plan, id: "full", plan_date: tomorrow, estimate_minutes: 600 },
  };
  const justBeforeLimit = {
    ...slot,
    title: "Almost 100 hours",
    plan: { ...slot.plan, id: "shorter", plan_date: "2028-03-01", estimate_minutes: 5999 },
  };
  function Month({ pending }: { pending: boolean }) {
    return (
      <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
        <CalendarMonth
          dates={calendarDates("month", today)}
          selected={today}
          today={today}
          slots={[overdue, extended, fullGoal, justBeforeLimit]}
          goal={600}
          select={select}
          onDrop={onDrop}
          controls={{ onOpen: openSlot, onDragStart, pending }}
          narrow={false}
          hideWeekends
          openDay={openDay}
        />
      </NextIntlClientProvider>
    );
  }
  const { rerender } = render(<Month pending={false} />);
  const month = within(screen.getByRole("region", { name: "Month calendar" }));
  for (const weekday of ["Mon", "Tue", "Wed", "Thu", "Fri"])
    expect(month.getByText(weekday, { exact: true })).toBeVisible();
  expect(month.queryByText("Sat", { exact: true })).not.toBeInTheDocument();
  expect(month.queryByText("Sun", { exact: true })).not.toBeInTheDocument();
  const todayButton = month.getByRole("button", { name: "Monday, February 28, 2028" });
  expect(todayButton).toHaveAttribute("aria-current", "date");
  expect(todayButton).not.toHaveAttribute("aria-pressed");
  expect(month.queryByRole("button", { name: "Sunday, February 27, 2028" })).toBeNull();
  fireEvent.click(todayButton);
  expect(openDay).toHaveBeenCalledWith(today);
  expect(select).not.toHaveBeenCalled();
  const previous = month.getByRole("button", { name: /Friday, February 25, 2028.*overdue/i });
  const cell = previous.parentElement!;
  const shortDay = within(cell).getByTitle("Planned 300 of 600 min");
  const longDay = within(todayButton.parentElement!).getByTitle("Planned 6000 of 600 min");
  expect(within(shortDay).getByText("5:00")).toBeVisible();
  expect(within(shortDay).getByText("300 min").parentElement).not.toHaveClass("text-destructive");
  expect(shortDay.querySelector("[style]")).toHaveStyle({ width: "50%" });
  expect(within(longDay).getByText("100")).toBeVisible();
  expect(within(longDay).getByText("6000 min").parentElement).toHaveClass("text-destructive");
  expect(longDay.querySelector("[style]")).toHaveStyle({ width: "100%" });
  expect(longDay.querySelector("[style]")).toHaveClass("bg-destructive");
  const full = month.getByTitle("Planned 600 of 600 min");
  expect(within(full).getByText("600 min").parentElement).not.toHaveClass("text-destructive");
  expect(full.querySelector("[style]")).toHaveStyle({ width: "100%" });
  expect(full.querySelector("[style]")).not.toHaveClass("bg-destructive");
  expect(month.getByText("99:59")).toBeVisible();
  const different = { types: ["text/plain"], dropEffect: "none" };
  fireEvent.dragOver(cell, { dataTransfer: different });
  expect(different.dropEffect).toBe("none");
  const transfer = { types: ["application/x-orbit-plan"], dropEffect: "none" };
  fireEvent.dragOver(cell, { dataTransfer: transfer });
  expect(transfer.dropEffect).toBe("move");
  fireEvent.drop(cell, { dataTransfer: transfer });
  expect(onDrop).toHaveBeenCalledWith(expect.anything(), past);

  const scheduled = within(cell).getByRole("button", { name: "Prepare quarterly review" });
  expect(scheduled).toHaveAttribute("draggable", "true");
  fireEvent.dragStart(scheduled, { dataTransfer: transfer });
  expect(onDragStart).toHaveBeenCalledWith(expect.anything(), overdue);
  fireEvent.click(scheduled);
  expect(openSlot).toHaveBeenCalledWith({ date: past, plan: overdue.plan });
  rerender(<Month pending />);
  expect(scheduled).toHaveAttribute("draggable", "false");
});

it("keeps day counts, overflow and overdue status scoped to their month cells", () => {
  const past = "2028-02-24";
  const later = "2028-02-25";
  const timed = "2028-02-23";
  const openDay = vi.fn();
  const slots = [
    ...["First", "Second", "Third", "Fourth", "Fifth"].map((title, index) => ({
      ...slot,
      title,
      plan: {
        ...slot.plan,
        id: title,
        plan_date: past,
        estimate_minutes: 3,
        completed_at: index ? past : null,
      },
    })),
    {
      ...slot,
      title: "Canceled review",
      editable: false,
      plan: { ...slot.plan, id: "canceled", plan_date: later, canceled_at: later },
    },
    {
      ...slot,
      title: "Completed briefing",
      editable: false,
      plan: {
        ...slot.plan,
        id: "done",
        kind: "meeting",
        plan_date: timed,
        completed_at: timed,
        starts_at: `${timed}T09:10:00Z`,
        duration_minutes: 20,
        time_mode: "timed",
      },
    },
    {
      ...slot,
      title: "Held discussion",
      plan: { ...slot.plan, id: "past-meeting", kind: "meeting", plan_date: "2028-02-22" },
    },
    {
      ...slot,
      title: "Completed task",
      plan: { ...slot.plan, id: "past-task", plan_date: "2028-02-21", completed_at: "2028-02-21" },
    },
  ] satisfies PlanSlot[];
  render(
    <NextIntlClientProvider locale="en" timeZone="UTC" messages={messages}>
      <CalendarMonth
        dates={calendarDates("month", today)}
        selected={today}
        today={today}
        slots={slots}
        select={vi.fn()}
        onDrop={vi.fn()}
        controls={{ onOpen: vi.fn() }}
        narrow={false}
        hideWeekends={false}
        openDay={openDay}
      />
    </NextIntlClientProvider>,
  );
  const month = within(screen.getByRole("region", { name: "Month calendar" }));
  const date = month.getByRole("button", {
    name: "Thursday, February 24, 2028 · Has overdue slots",
  });
  const cell = within(date.parentElement!);
  expect(date.querySelector("[aria-hidden]")).toHaveClass("bg-destructive");
  const current = month.getByRole("button", { name: "Monday, February 28, 2028" });
  expect(current.querySelector("[aria-hidden]")).toBeNull();
  expect(within(current).getByText("28")).toHaveClass("font-bold", "text-teal-800");
  expect(within(date).getByText("24")).not.toHaveClass("font-bold");
  expect(cell.getByLabelText("5 slots")).toHaveTextContent("5");
  expect(cell.getByTitle("15 min")).toBeVisible();
  expect(cell.getByText("0:15")).toBeVisible();
  expect(
    cell.getAllByRole("button").map((node) => node.getAttribute("aria-label") ?? node.textContent),
  ).toEqual([
    "Thursday, February 24, 2028 · Has overdue slots",
    "First",
    "Second",
    "Third",
    "2 more",
  ]);
  expect(cell.getByRole("button", { name: "Second" })).toHaveAccessibleDescription(
    "No time · Done",
  );
  fireEvent.click(cell.getByRole("button", { name: "2 more" }));
  expect(openDay).toHaveBeenCalledExactlyOnceWith(past);

  const canceled = within(
    month.getByRole("button", { name: "Friday, February 25, 2028" }).parentElement!,
  );
  const canceledCard = canceled.getByTitle("Canceled review · No time · Canceled");
  expect(canceledCard).toHaveClass("line-through");
  expect(within(canceledCard).getByText("No time · Canceled")).toBeInTheDocument();
  expect(canceled.queryByRole("button", { name: "Canceled review" })).not.toBeInTheDocument();
  expect(canceled.getByLabelText("1 slot")).toHaveTextContent("1");
  expect(canceled.queryByTitle(/min/)).not.toBeInTheDocument();
  const done = within(
    month.getByRole("button", { name: "Wednesday, February 23, 2028" }).parentElement!,
  );
  const timedCard = done.getByTitle("Completed briefing · 09:10–09:30 · Done");
  expect(within(timedCard).getAllByText(/09:10–09:30/)).toHaveLength(1);
  expect(within(timedCard).getByText("Done", { exact: true })).toBeInTheDocument();
  const empty = within(
    month.getByRole("button", { name: "Monday, February 28, 2028" }).parentElement!,
  );
  expect(empty.queryByLabelText(/\d+ slots?/)).not.toBeInTheDocument();
  expect(empty.queryByRole("button", { name: /more/ })).not.toBeInTheDocument();
  expect(month.getByRole("button", { name: "Tuesday, February 22, 2028" })).toBeVisible();
  expect(month.getByRole("button", { name: "Monday, February 21, 2028" })).toBeVisible();
});

it("keeps adjacent dates visible and uses the visible week boundaries for month layout", () => {
  const dates = calendarDates("month", today);
  function Month({ weekdays }: { weekdays: boolean }) {
    return (
      <NextIntlClientProvider locale="en" timeZone="UTC" messages={messages}>
        <CalendarMonth
          dates={dates}
          selected={today}
          today={today}
          slots={[
            ["Outside before", "2028-01-30"],
            ["First visible date", "2028-01-31"],
            ["Last visible date", "2028-03-12"],
            ["Outside after", "2028-03-13"],
          ].map(([title, plan_date]) => ({
            ...slot,
            title,
            plan: { ...slot.plan, id: title, plan_date },
          }))}
          select={vi.fn()}
          onDrop={vi.fn()}
          controls={{}}
          narrow={false}
          hideWeekends={weekdays}
          openDay={vi.fn()}
        />
      </NextIntlClientProvider>
    );
  }
  const view = render(<Month weekdays={false} />);
  const month = within(screen.getByRole("region", { name: "Month calendar" }));
  const cell = (name: string) => month.getByRole("button", { name }).parentElement!;
  const first = cell("Monday, January 31, 2028 · Has overdue slots");
  const sunday = cell("Sunday, February 6, 2028");
  const previous = cell("Sunday, March 5, 2028");
  const last = cell("Sunday, March 12, 2028");
  const selected = cell("Monday, February 28, 2028");
  expect(within(first).getByText("First visible date")).toBeVisible();
  expect(within(last).getByText("Last visible date")).toBeVisible();
  expect(month.queryByText(/Outside (before|after)/)).not.toBeInTheDocument();
  expect(first).toHaveClass("bg-muted/30");
  expect(first).not.toHaveClass("border-e-0");
  expect(last).toHaveClass("bg-muted/30", "border-e-0", "border-b-0");
  expect(sunday).toHaveClass("border-e-0");
  expect(sunday).not.toHaveClass("bg-muted/30");
  expect(previous).not.toHaveClass("border-b-0");
  expect(selected).toHaveClass("ring-1");
  expect(first).not.toHaveClass("ring-1");
  expect(within(first).getByRole("button")).toHaveTextContent("31");
  expect(within(last).getByRole("button")).toHaveTextContent("12");
  view.rerender(<Month weekdays />);
  const friday = cell("Friday, February 4, 2028");
  const finalWeek = cell("Monday, March 6, 2028");
  expect(friday).toHaveClass("border-e-0");
  expect(finalWeek).toHaveClass("border-b-0");
  expect(month.queryByText("Last visible date")).not.toBeInTheDocument();
});

it("shows exactly three month entries without overflow or a drag handle when moving is unavailable", () => {
  const slots = ["Breakfast", "Lunch", "Dinner"].map((title) => ({
    ...slot,
    title,
    plan: { ...slot.plan, id: title },
  }));
  render(
    <NextIntlClientProvider locale="en" timeZone="UTC" messages={messages}>
      <CalendarMonth
        dates={calendarDates("month", today)}
        today={today}
        selected={today}
        slots={slots}
        controls={{ onOpen: vi.fn() }}
        hideWeekends={false}
        narrow={false}
        onDrop={vi.fn()}
        select={vi.fn()}
        openDay={vi.fn()}
      />
    </NextIntlClientProvider>,
  );
  const cell = within(screen.getByLabelText("Tuesday, February 29, 2028").parentElement!);
  expect(cell.getAllByRole("button")).toHaveLength(4);
  const dinner = cell.getByRole("button", { name: "Dinner" });
  expect(dinner).toHaveAttribute("draggable", "false");
  const errors = vi.fn();
  window.addEventListener("error", errors);
  try {
    fireEvent.dragStart(dinner);
    expect(errors).not.toHaveBeenCalled();
  } finally {
    window.removeEventListener("error", errors);
  }
});

it("clips both ends of a multi-day agenda item to the loaded dates", () => {
  const trip: PlanSlot = {
    ...slot,
    title: "Trip",
    plan: {
      ...slot.plan,
      plan_date: "2028-02-25",
      time_mode: "all_day",
      span_days: 9,
    },
  };
  const after = {
    ...slot,
    title: "Later",
    plan: { ...slot.plan, id: "after", plan_date: "2028-03-01" },
  };
  render(
    <NextIntlClientProvider locale="en" timeZone="UTC" messages={messages}>
      <StatefulAgenda
        dates={calendarDates("list", today)}
        selected={today}
        today={today}
        slots={[trip, after]}
        visibleRange={{ from: today, to: tomorrow }}
        controls={{}}
        onDrop={vi.fn()}
        select={vi.fn()}
      />
    </NextIntlClientProvider>,
  );
  expect(screen.getByRole("button", { name: "Monday, February 28" })).toHaveTextContent("0/0");
  expect(screen.getByRole("button", { name: "Tuesday, February 29" })).toHaveTextContent("0/0");
  expect(screen.getAllByText("Trip")).toHaveLength(2);
  expect(screen.queryByText("Later")).not.toBeInTheDocument();
});

it("opens the selected agenda day while honoring coverage and drop dates outside the strip", () => {
  const from = "2028-02-22";
  const missing = {
    ...slot,
    title: "Outside coverage",
    plan: { ...slot.plan, id: "past", plan_date: "2028-02-21" },
  };
  const visible = {
    ...slot,
    title: "In coverage",
    plan: { ...slot.plan, id: "visible", plan_date: from },
  };
  const select = vi.fn();
  const onDrop = vi.fn();
  const unestimated = {
    ...visible,
    title: "Without estimate",
    plan: { ...visible.plan, id: "unestimated", estimate_minutes: null },
  };
  function Agenda({
    loading,
    selected = tomorrow,
    goal,
  }: {
    loading?: boolean;
    selected?: string;
    goal?: number;
  }) {
    return (
      <NextIntlClientProvider locale="en" timeZone="UTC" messages={messages}>
        <StatefulAgenda
          dates={calendarDates("list", today)}
          selected={selected}
          today={today}
          slots={[missing, visible, unestimated]}
          goal={goal}
          select={select}
          onDrop={onDrop}
          controls={{ empty: loading ? null : undefined }}
          visibleRange={{ from, to: "2028-03-05" }}
        />
      </NextIntlClientProvider>
    );
  }
  const view = render(<Agenda loading />);
  const dates = within(screen.getByRole("group", { name: "Days of the week" }));
  const monday = dates.getByRole("button", { name: "Go to Monday, February 28" });
  const tuesday = dates.getByRole("button", { name: "Go to Tuesday, February 29" });
  expect(monday).toHaveAttribute("aria-current", "date");
  expect(monday).toHaveAttribute("aria-pressed", "false");
  expect(monday).not.toHaveClass("bg-teal-100");
  expect(tuesday).toHaveClass("bg-teal-100");
  expect(tuesday).toHaveAttribute("aria-pressed", "true");
  expect(tuesday).not.toHaveAttribute("aria-current");
  expect(tuesday).toHaveTextContent(/Tue\s*29/);
  const current = screen.getByRole("button", { name: "Monday, February 28" });
  expect(current).toHaveAttribute("aria-expanded", "true");
  expect(current).toHaveAttribute("aria-current", "date");
  expect(current).toHaveClass("text-teal-700");
  const section = current.closest("section")!;
  const scroll = vi.mocked(HTMLElement.prototype.scrollIntoView);
  scroll.mockClear();
  const frame = vi.spyOn(window, "requestAnimationFrame").mockReturnValue(1);
  fireEvent.click(monday);
  const scrollToDay = frame.mock.calls[0]?.[0];
  frame.mockRestore();
  scrollToDay?.(0);
  expect(scroll).toHaveBeenCalledExactlyOnceWith({ block: "start" });
  expect(scroll.mock.contexts).toEqual([section]);
  expect(select).toHaveBeenCalledExactlyOnceWith(today);
  const loaded = screen.getByRole("button", { name: "Tuesday, February 22" });
  const selected = screen.getByRole("button", { name: "Tuesday, February 29" });
  expect(loaded).toHaveAttribute("aria-expanded", "false");
  expect(loaded.querySelector("svg")).toHaveClass("-rotate-90");
  expect(screen.queryByText("In coverage")).not.toBeInTheDocument();
  expect(screen.queryByText("Outside coverage")).not.toBeInTheDocument();
  expect(loaded).toHaveTextContent("0/2");
  expect(within(loaded).getByText("1 without an estimate")).toBeVisible();
  const workload = within(loaded).getByText("5 hr");
  expect(workload).not.toHaveClass("text-destructive");
  expect(selected).toHaveTextContent(/^Tuesday, February 29$/);
  expect(selected).toHaveAttribute("aria-expanded", "true");
  expect(selected).not.toHaveAttribute("aria-current");
  expect(selected).not.toHaveClass("text-teal-700");
  expect(selected.querySelector("svg")).not.toHaveClass("-rotate-90");
  expect(screen.queryByText("No slots planned for this day.")).not.toBeInTheDocument();
  const transfer = { types: ["application/x-orbit-plan"], dropEffect: "none" };
  fireEvent.dragOver(loaded, { dataTransfer: transfer });
  expect(transfer.dropEffect).toBe("move");
  fireEvent.drop(loaded, { dataTransfer: transfer });
  fireEvent.drop(tuesday, { dataTransfer: transfer });
  expect(onDrop.mock.calls.map(([, date]) => date)).toEqual([from, tomorrow]);
  view.rerender(<Agenda goal={300} />);
  expect(workload).not.toHaveClass("text-destructive");
  expect(selected).toHaveTextContent("0/0");
  expect(within(selected).queryByText("0 without an estimate")).not.toBeInTheDocument();
  expect(
    within(selected.closest("section")!).getByText("No slots planned for this day."),
  ).toBeVisible();
  view.rerender(<Agenda goal={299} selected={from} />);
  expect(workload).toHaveClass("text-destructive");
  expect(loaded).toHaveAttribute("aria-expanded", "true");
  expect(screen.getByText("In coverage")).toBeVisible();
  Object.defineProperty(section, "scrollIntoView", { value: undefined });
  scrollToDay?.(0);
  expect(scroll).toHaveBeenCalledOnce();
  view.unmount();
  scrollToDay?.(0);
  expect(scroll).toHaveBeenCalledOnce();
});
