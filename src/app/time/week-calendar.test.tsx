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
  fireEvent.click(month.getByLabelText("Tuesday, February 29, 2028"));
  expect(screen.getByText("Planned 300 of 240 min")).toBeVisible();
  expect(
    within(screen.getByRole("list", { name: "Day plan" })).getByText("Prepare quarterly review"),
  ).toBeVisible();
  expect(openDay).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText("Open day"));
  expect(openDay).toHaveBeenLastCalledWith(tomorrow);
});

it("shows loaded agenda days outside the current week without expanding them automatically", async () => {
  const older = { ...slot, plan: { ...slot.plan, plan_date: "2028-02-22" } };
  render(
    <NextIntlClientProvider locale="en" timeZone="UTC" messages={messages}>
      <CalendarAgenda
        dates={calendarDates("list", today)}
        selected={today}
        today={today}
        slots={[older]}
        select={vi.fn()}
        onDrop={vi.fn()}
        controls={{}}
      />
    </NextIntlClientProvider>,
  );
  const heading = screen.getByText(/Tuesday, February 22/);
  expect(heading.closest("details")).not.toHaveAttribute("open");
  await userEvent.click(heading);
  expect(screen.getByText("Prepare quarterly review")).toBeVisible();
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
        controls={{ onOpen: open }}
        narrow
        hideWeekends={false}
        openDay={vi.fn()}
      />
    </NextIntlClientProvider>,
  );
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
  function Month({ pending }: { pending: boolean }) {
    return (
      <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
        <CalendarMonth
          dates={calendarDates("month", today)}
          selected={today}
          today={today}
          slots={[overdue, extended]}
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
  const todayButton = month.getByRole("button", { name: "Monday, February 28, 2028" });
  expect(todayButton).toHaveAttribute("aria-current", "date");
  expect(todayButton).not.toHaveAttribute("aria-pressed");
  expect(month.queryByRole("button", { name: "Sunday, February 27, 2028" })).toBeNull();
  fireEvent.click(todayButton);
  expect(openDay).toHaveBeenCalledWith(today);
  expect(select).not.toHaveBeenCalled();
  const previous = month.getByRole("button", { name: /Friday, February 25, 2028.*overdue/i });
  const cell = previous.parentElement!;
  expect(within(cell).getByText("5:00")).toBeVisible();
  expect(within(todayButton.parentElement!).getByText("100")).toBeVisible();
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
