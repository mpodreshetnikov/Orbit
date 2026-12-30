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
