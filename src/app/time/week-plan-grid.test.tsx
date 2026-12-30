import React from "react";
import { fireEvent, render, screen, within } from "@testing-library/react";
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

it("snaps a click to a quarter-hour and clamps clicks at the day boundaries", () => {
  const onOpen = vi.fn();
  render(
    <NextIntlClientProvider locale="en" timeZone="UTC" messages={messages}>
      <PlanWeekGrid
        days={[date]}
        selected={date}
        today={date}
        slots={[]}
        canAdd
        onOpen={onOpen}
        onAction={vi.fn()}
        onDrop={vi.fn()}
        onDragStart={vi.fn()}
        pending={false}
      />
    </NextIntlClientProvider>,
  );
  const [wholeDay, timedArea] = screen.getAllByRole("button", {
    name: `${messages.time.planner.add} · ${date}`,
  });
  fireEvent.click(wholeDay);
  expect(onOpen).toHaveBeenLastCalledWith({ date });
  expect(timedArea).toHaveAttribute("tabindex", "-1");
  Object.defineProperty(timedArea, "clientHeight", { value: 1152, configurable: true });
  vi.spyOn(timedArea, "getBoundingClientRect").mockReturnValue({ top: 20 } as DOMRect);
  for (const [clientY, startTime] of [
    [15, "00:00"],
    [710, "14:15"],
    [1180, "23:45"],
  ] as const) {
    fireEvent.click(timedArea, { clientY });
    expect(onOpen).toHaveBeenLastCalledWith({ date, startTime });
  }
});

it("fits timing and location into different card heights and marks an overnight slot", () => {
  const short = { ...timed, location: "Small room" };
  const long = {
    ...timed,
    id: "long",
    location: "Workshop",
    starts_at: `${date}T09:15:00Z`,
    duration_minutes: 60,
  };
  const overnight = {
    ...timed,
    id: "overnight",
    starts_at: `${date}T23:45:00Z`,
    duration_minutes: 60,
    canceled_at: `${date}T12:00:00Z`,
  };
  const onDragStart = vi.fn();
  const onDrop = vi.fn();
  function Grid({ pending }: { pending: boolean }) {
    return (
      <NextIntlClientProvider locale="en" timeZone="UTC" messages={messages}>
        <PlanWeekGrid
          days={[date]}
          selected={date}
          today={date}
          slots={[
            { plan: short, title: "Short slot", editable: true },
            { plan: long, title: "Long slot", editable: true, color: 2 },
            { plan: overnight, title: "Overnight slot", editable: false },
          ]}
          canAdd={false}
          onOpen={vi.fn()}
          onAction={vi.fn()}
          onDrop={onDrop}
          onDragStart={onDragStart}
          pending={pending}
        />
      </NextIntlClientProvider>
    );
  }
  const { rerender } = render(<Grid pending={false} />);
  const shortTitle = screen.getByRole("button", { name: "Short slot" });
  const longTitle = screen.getByRole("button", { name: "Long slot" });
  expect(shortTitle).toHaveAccessibleDescription("09:10–09:25 · Small room");
  expect(screen.queryByText("Small room", { exact: true })).toBeNull();
  expect(screen.getByText("Workshop", { exact: true })).toBeVisible();
  expect(shortTitle).toHaveStyle({ WebkitLineClamp: "1" });
  expect(longTitle).toHaveStyle({ WebkitLineClamp: "3" });
  const shortCard = shortTitle.closest<HTMLElement>("[draggable]")!;
  const longCard = longTitle.closest<HTMLElement>("[draggable]")!;
  expect(shortCard.style.width).toContain("50%");
  expect(longCard.style.left).toContain("50%");
  expect(longCard).toHaveClass("border-l-amber-700");
  const overnightCard = screen
    .getByText("Overnight slot", { exact: true })
    .closest<HTMLElement>("[draggable]")!;
  expect(overnightCard).toHaveClass("line-through");
  expect(
    within(overnightCard).getByRole("img", { name: messages.time.planner.continues }),
  ).toBeVisible();
  const transfer = { types: ["application/x-orbit-plan"], dropEffect: "none" };
  const dropTarget = shortCard.parentElement!;
  fireEvent.dragOver(dropTarget, { dataTransfer: transfer });
  expect(transfer.dropEffect).toBe("move");
  fireEvent.drop(dropTarget, { dataTransfer: transfer });
  expect(onDrop).toHaveBeenCalledWith(expect.anything(), date);
  fireEvent.dragStart(shortCard, { dataTransfer: transfer });
  expect(onDragStart).toHaveBeenCalledWith(expect.anything(), {
    plan: short,
    title: "Short slot",
    editable: true,
  });
  expect(shortCard).toHaveAttribute("draggable", "true");
  rerender(<Grid pending />);
  expect(shortCard).toHaveAttribute("draggable", "false");
});

it("scrolls to the earliest hour and centers the selected column only when the week overflows", () => {
  const observe = vi.fn();
  const disconnect = vi.fn();
  let resize = () => {};
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(callback: () => void) {
        resize = callback;
      }
      observe = observe;
      disconnect = disconnect;
    },
  );
  const offset = vi.spyOn(HTMLElement.prototype, "offsetTop", "get").mockImplementation(function (
    this: HTMLElement,
  ) {
    return Number(this.dataset.hour ?? 0) * 48;
  });
  const selected = "2028-02-29";
  try {
    const { unmount } = render(
      <NextIntlClientProvider locale="en" timeZone="UTC" messages={messages}>
        <PlanWeekGrid
          days={[date, selected]}
          selected={selected}
          today={date}
          slots={[
            {
              plan: { ...timed, starts_at: `${date}T06:30:00Z` },
              title: "Early slot",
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
    const grid = screen.getByRole("region", { name: "Week calendar" });
    expect(grid.scrollTop).toBe(288);
    expect(observe).toHaveBeenCalledWith(grid);
    const [day, next] = within(grid).getAllByRole("heading", { level: 3 });
    expect(day).toHaveAttribute("aria-current", "date");
    expect(next).not.toHaveAttribute("aria-current");
    const column = next.parentElement!.parentElement!;
    const gutter = column.parentElement!.firstElementChild!;
    Object.defineProperties(grid, { clientWidth: { value: 300 }, scrollWidth: { value: 900 } });
    Object.defineProperties(column, { offsetLeft: { value: 450 }, clientWidth: { value: 150 } });
    Object.defineProperty(gutter, "clientWidth", { value: 50 });
    resize();
    expect(grid.scrollLeft).toBe(350);
    unmount();
    expect(disconnect).toHaveBeenCalledOnce();
  } finally {
    offset.mockRestore();
    vi.unstubAllGlobals();
  }
});
