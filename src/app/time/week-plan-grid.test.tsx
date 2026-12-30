import React from "react";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { expect, it, vi } from "vitest";
import type { TimePlan } from "@/hooks/use-time-plans";
import messages from "@/messages/en.json";
import { PlanWeekGrid } from "./week-plan-grid";

const date = "2028-02-28";
const timed = {
  id: "task",
  plan_date: date,
  kind: "task",
  source: "native",
  time_mode: "timed",
  time_zone: "UTC",
  starts_at: `${date}T09:10:00Z`,
  duration_minutes: 15,
} as TimePlan;

const imported = {
  ...timed,
  id: "meeting",
  kind: "meeting",
  source: "calendar",
  starts_at: `${date}T09:20:00Z`,
  duration_minutes: 60,
  calendar: {
    link_id: "link",
    calendar_id: "google",
    state: "conflict",
    can_write: false,
    visible_in_view: true,
  },
} satisfies TimePlan;

it.each([
  { view: "Day calendar", days: [date] },
  { view: "Week calendar", days: [date, "2028-02-29", "2028-03-01", "2028-03-02", "2028-03-03"] },
])(
  "keeps precise time in the description and actions available in the $view",
  async ({ view, days }) => {
    const taskTitle = "Prepare the quarterly review";
    const meetingTitle = "Review the launch plan with the engineering team";
    const open = vi.fn();
    render(
      <NextIntlClientProvider locale="en" timeZone="UTC" messages={messages}>
        <PlanWeekGrid
          days={days}
          selected={date}
          today={date}
          slots={[
            { plan: timed, title: taskTitle, editable: true },
            { plan: imported, title: meetingTitle, editable: false },
          ]}
          canAdd={false}
          onOpen={open}
          onAction={vi.fn()}
          onDrop={vi.fn()}
          onDragStart={vi.fn()}
          pending={false}
        />
      </NextIntlClientProvider>,
    );
    const grid = within(screen.getByRole("region", { name: view }));
    expect(grid.getByText("09:00")).toBeVisible();
    const task = grid.getByRole("button", { name: taskTitle });
    expect(task).toBeVisible();
    expect(task).toHaveAccessibleDescription("09:10–09:25");
    expect(grid.getByText("09:10–09:25")).not.toBeVisible();
    const meeting = grid.getByRole("button", { name: meetingTitle });
    expect(meeting).toHaveAccessibleDescription(
      "09:20–10:20 · Google Calendar · Changes need review",
    );
    expect(
      grid.getByTitle(`${meetingTitle} · 09:20–10:20 · Google Calendar · Changes need review`),
    ).toBeVisible();
    expect(grid.getByText("09:20–10:20 · Google Calendar · Changes need review")).not.toBeVisible();
    expect(grid.queryByRole("img", { name: /Google Calendar/ })).not.toBeInTheDocument();

    const user = userEvent.setup();
    await user.tab();
    await user.tab();
    expect(task).toHaveFocus();
    await user.keyboard("{Enter}");
    expect(open).toHaveBeenLastCalledWith({ date, plan: timed });
    await user.tab();
    expect(grid.getByRole("button", { name: `Actions for ${taskTitle}` })).toHaveFocus();
    await user.keyboard("{Enter}");
    expect(screen.getByRole("menuitem", { name: "Edit slot" })).toBeVisible();
  },
);

it("labels all-day and unscheduled slots separately in the grid header", () => {
  render(
    <NextIntlClientProvider locale="en" timeZone="UTC" messages={messages}>
      <PlanWeekGrid
        days={[date]}
        selected={date}
        today={date}
        slots={[
          {
            plan: { ...imported, time_mode: "all_day", starts_at: null, duration_minutes: null },
            title: "Out of office",
            editable: false,
          },
          {
            plan: { ...timed, time_mode: "date_only", starts_at: null, duration_minutes: null },
            title: "Read launch notes",
            editable: true,
          },
        ]}
        canAdd={false}
        onOpen={vi.fn()}
        onAction={vi.fn()}
        onDrop={vi.fn()}
        onDragStart={vi.fn()}
        pending={false}
      />
    </NextIntlClientProvider>,
  );
  expect(screen.getByText("All day")).toBeVisible();
  expect(screen.getByText("No time", { selector: ":not([hidden])" })).toBeVisible();
  expect(screen.getByRole("button", { name: "Out of office" })).toHaveAccessibleDescription(
    "All day · Google Calendar · Changes need review",
  );
  expect(screen.queryByRole("img", { name: /Google Calendar/ })).not.toBeInTheDocument();
});
