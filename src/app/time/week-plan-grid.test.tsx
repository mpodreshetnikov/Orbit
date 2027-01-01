import React from "react";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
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

it("continues a timed slot across midnight with keyboard handles at its real endpoints", async () => {
  const following = "2028-02-29";
  const slot = {
    plan: { ...timed, starts_at: `${date}T23:45:00Z`, duration_minutes: 30 },
    title: "Overnight work",
    editable: true,
  };
  const resize = vi.fn();
  render(
    <NextIntlClientProvider locale="en" timeZone="UTC" messages={messages}>
      <PlanWeekGrid
        days={[date, following]}
        selected={date}
        today={date}
        slots={[slot]}
        canAdd={false}
        onOpen={vi.fn()}
        onAction={vi.fn()}
        onDrop={vi.fn()}
        onDragStart={vi.fn()}
        onResize={resize}
        pending={false}
      />
    </NextIntlClientProvider>,
  );
  const start = screen.getByRole("button", { name: "Adjust start of Overnight work" });
  const end = screen.getByRole("button", { name: "Adjust end of Overnight work" });
  expect(start.closest("[data-plan-id]")).not.toBe(end.closest("[data-plan-id]"));
  const firstSlot = within(start.closest<HTMLElement>("[data-plan-id]")!);
  const followingSlot = within(end.closest<HTMLElement>("[data-plan-id]")!);
  for (const segment of [firstSlot, followingSlot]) {
    expect(segment.getByRole("img", { name: messages.time.planner.continues })).toBeVisible();
  }
  expect(start).toHaveClass("top-0");
  expect(start).not.toHaveClass("bottom-0");
  expect(end).toHaveClass("bottom-0");
  expect(end).not.toHaveClass("top-0");
  firstSlot.getByRole("button", { name: "Actions for Overnight work" }).focus();
  const user = userEvent.setup();
  await user.tab();
  expect(start).toHaveFocus();
  expect(fireEvent.keyDown(start, { key: "Home" })).toBe(true);
  expect(resize).not.toHaveBeenCalled();
  await user.keyboard("{ArrowUp}");
  end.focus();
  await user.keyboard("{ArrowDown}{ArrowUp}");
  expect(resize.mock.calls).toEqual([
    [slot, date, "start", 1410],
    [slot, following, "end", 30],
    [slot, following, "end", 0],
  ]);
  fireEvent.pointerDown(start, { clientY: 100 });
  fireEvent.pointerMove(start, { clientY: 88 });
  expect(firstSlot.getByRole("status")).toHaveTextContent("23:30–00:00");
  expect(followingSlot.queryByRole("status")).not.toBeInTheDocument();
  fireEvent.pointerCancel(start);
});

it("previews snapped pointer movement and can cancel the resize without changing the slot", () => {
  const resize = vi.fn();
  const slot = {
    plan: { ...timed, starts_at: `${date}T09:00:00Z`, duration_minutes: 60 },
    title: "Resizable work",
    editable: true,
  };
  const canceled = {
    ...slot,
    title: "Canceled work",
    plan: { ...slot.plan, id: "canceled", canceled_at: date },
  };
  render(
    <NextIntlClientProvider locale="en" timeZone="UTC" messages={messages}>
      <PlanWeekGrid
        days={[date]}
        selected={date}
        today={date}
        slots={[slot, canceled]}
        canAdd={false}
        onOpen={vi.fn()}
        onAction={vi.fn()}
        onDrop={vi.fn()}
        onDragStart={vi.fn()}
        onResize={resize}
        pending={false}
      />
    </NextIntlClientProvider>,
  );
  const start = screen.getByRole("button", { name: "Adjust start of Resizable work" });
  const card = start.closest<HTMLElement>("[data-plan-id]")!;
  expect(
    screen.queryByRole("button", { name: "Adjust start of Canceled work" }),
  ).not.toBeInTheDocument();
  Object.defineProperty(card.parentElement!, "clientHeight", { value: 576, configurable: true });
  const capture = vi.fn();
  Object.defineProperty(start, "setPointerCapture", { value: capture });
  const focus = vi.spyOn(start, "focus");
  const preview = within(card);

  fireEvent.pointerMove(start, { clientY: 106 });
  expect(preview.queryByRole("status")).not.toBeInTheDocument();
  fireEvent.pointerDown(start, { clientY: 100, pointerId: 7 });
  expect(capture).toHaveBeenCalledExactlyOnceWith(7);
  expect(focus).toHaveBeenCalledExactlyOnceWith({ preventScroll: true });
  expect(start).toHaveFocus();
  expect(card).toHaveAttribute("draggable", "false");
  const otherSlot = within(
    screen.getByText("Canceled work").closest<HTMLElement>("[data-plan-id]")!,
  );
  expect(otherSlot.queryByRole("status")).not.toBeInTheDocument();
  expect(
    preview.queryByRole("img", { name: messages.time.planner.continues }),
  ).not.toBeInTheDocument();
  fireEvent.pointerMove(start, { clientY: 106 });
  expect(preview.getByRole("status")).toHaveTextContent("09:15–10:00");
  expect(card.style.top).toBe(`${(555 / 1440) * 100}%`);
  fireEvent.pointerUp(start);
  expect(preview.queryByRole("status")).not.toBeInTheDocument();
  expect(resize).toHaveBeenCalledExactlyOnceWith(slot, date, "start", 555);

  Object.defineProperty(card.parentElement!, "clientHeight", { value: 0 });
  const end = screen.getByRole("button", { name: "Adjust end of Resizable work" });
  fireEvent.pointerDown(end, { clientY: 100 });
  fireEvent.pointerMove(end, { clientY: 112 });
  expect(preview.getByRole("status")).toHaveTextContent("09:00–10:15");
  expect(card.style.height).toBe(`${(75 / 1440) * 100}%`);
  fireEvent.keyDown(end, { key: "Escape" });
  fireEvent.pointerUp(end);
  expect(preview.queryByRole("status")).not.toBeInTheDocument();
  expect(card).toHaveAttribute("draggable", "true");

  fireEvent.pointerDown(end, { clientY: 100 });
  fireEvent.pointerMove(end, { clientY: 112 });
  fireEvent.pointerCancel(end);
  fireEvent.pointerUp(end);
  expect(preview.queryByRole("status")).not.toBeInTheDocument();
  fireEvent.pointerDown(end, { clientY: 100 });
  fireEvent.pointerUp(end);
  expect(resize).toHaveBeenCalledOnce();
});

it("catches up to a deep-linked slot after loading and advances the current-time marker", () => {
  const scroll = vi.mocked(HTMLElement.prototype.scrollIntoView);
  scroll.mockClear();
  vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] });
  vi.setSystemTime(new Date(`${date}T09:00:00Z`));
  const slot = { plan: timed, title: "Linked work", editable: true };
  const other = { ...slot, plan: { ...timed, id: "other" }, title: "Other work" };
  function grid(loaded: boolean, zone?: string, scrollTarget?: string) {
    return (
      <NextIntlClientProvider locale="en" timeZone="UTC" messages={messages}>
        <PlanWeekGrid
          days={[date, "2028-02-29"]}
          selected={date}
          today={date}
          slots={loaded ? [other, slot] : [other]}
          canAdd={false}
          onOpen={vi.fn()}
          onAction={vi.fn()}
          onDrop={vi.fn()}
          onDragStart={vi.fn()}
          pending={false}
          zone={zone}
          scrollTarget={scrollTarget}
        />
      </NextIntlClientProvider>
    );
  }
  try {
    const { rerender, unmount } = render(grid(false));
    const region = screen.getByRole("region", { name: "Week calendar" });
    expect(region.querySelector(".border-teal-600")).not.toBeInTheDocument();
    expect(vi.getTimerCount()).toBe(0);
    expect(scroll).not.toHaveBeenCalled();
    rerender(grid(false, "UTC", timed.id));
    const marker = region.querySelector<HTMLElement>(".border-teal-600")!;
    expect(region.querySelectorAll(".border-teal-600")).toHaveLength(1);
    expect(marker.style.top).toBe("37.5%");
    expect(scroll).not.toHaveBeenCalled();
    rerender(grid(true, "UTC", timed.id));
    expect(scroll).toHaveBeenCalledExactlyOnceWith({ block: "nearest", inline: "nearest" });
    const target = screen.getByRole("button", { name: "Linked work" }).closest("[data-plan-id]")!;
    expect(scroll.mock.contexts).toEqual([target]);
    Object.defineProperty(target, "scrollIntoView", { value: undefined });
    const findSlots = vi.spyOn(region, "querySelectorAll");
    rerender(grid(true, "UTC"));
    expect(findSlots).not.toHaveBeenCalledWith("[data-plan-id]");
    rerender(grid(true, "UTC", timed.id));
    expect(scroll).toHaveBeenCalledOnce();
    act(() => vi.advanceTimersByTime(60_000));
    expect(marker.style.top).toBe(`${(541 / 1440) * 100}%`);
    unmount();
    expect(vi.getTimerCount()).toBe(0);
  } finally {
    vi.useRealTimers();
  }
});

it.each([1, 2])(
  "marks only today and the weekend in both grid areas with today at index %i",
  (current) => {
    const days = ["2028-03-03", "2028-03-04", "2028-03-05", "2028-03-06"];
    render(
      <NextIntlClientProvider locale="en" timeZone="UTC" messages={messages}>
        <PlanWeekGrid
          days={days}
          selected={days[current]}
          today={days[current]}
          slots={[]}
          canAdd
          onOpen={vi.fn()}
          onAction={vi.fn()}
          onDrop={vi.fn()}
          onDragStart={vi.fn()}
          pending={false}
        />
      </NextIntlClientProvider>,
    );
    for (const [index, day] of days.entries()) {
      const [headerAdd, gridAdd] = screen.getAllByRole("button", { name: `Add slot · ${day}` });
      const header = headerAdd.parentElement!.parentElement!;
      const grid = gridAdd.parentElement!;
      expect(header.classList.contains("bg-teal-50/60")).toBe(index === current);
      expect(grid.classList.contains("bg-teal-50/30")).toBe(index === current);
      expect(header.classList.contains("bg-muted/30")).toBe(index === 3 - current);
      expect(grid.classList.contains("bg-muted/20")).toBe(index === 3 - current);
    }
  },
);

it("only drags movable unscheduled slots and suspends the controls during writes", () => {
  const slots = ["Available", "Tracking", "Read only"].map((title, index) => ({
    title,
    plan: {
      ...timed,
      id: title,
      time_mode: "date_only" as const,
      starts_at: null,
      duration_minutes: null,
    },
    editable: index !== 2,
  }));
  function grid(pending: boolean) {
    return (
      <NextIntlClientProvider locale="en" timeZone="UTC" messages={messages}>
        <PlanWeekGrid
          days={[date]}
          selected={date}
          today={date}
          slots={slots}
          canAdd={false}
          canMove={(plan) => plan.id !== "Tracking"}
          onOpen={vi.fn()}
          onAction={vi.fn()}
          onDrop={vi.fn()}
          onDragStart={vi.fn()}
          pending={pending}
        />
      </NextIntlClientProvider>
    );
  }
  const { rerender } = render(grid(false));
  const card = (title: string) => screen.getByText(title).closest("[data-plan-id]");
  expect(card("Available")).toHaveAttribute("draggable", "true");
  expect(card("Tracking")).toHaveAttribute("draggable", "false");
  expect(card("Read only")).toHaveAttribute("draggable", "false");
  rerender(grid(true));
  expect(card("Available")).toHaveAttribute("draggable", "false");
});

it.each([
  ["start", "09:00", 15, "ArrowDown", 554],
  ["end", "09:00", 15, "ArrowUp", 541],
  ["start", "00:00", 15, "ArrowUp", null],
  ["end", "23:45", 15, "ArrowDown", null],
] as const)(
  "keeps the %s handle within the slot and the day at %s",
  (edge, clock, duration, key, minute) => {
    const slot = {
      plan: { ...timed, starts_at: `${date}T${clock}:00Z`, duration_minutes: duration },
      title: "Boundary slot",
      editable: true,
    };
    const resize = vi.fn();
    render(
      <NextIntlClientProvider locale="en" timeZone="UTC" messages={messages}>
        <PlanWeekGrid
          days={[date]}
          selected={date}
          today={date}
          slots={[slot]}
          canAdd={false}
          onOpen={vi.fn()}
          onAction={vi.fn()}
          onDrop={vi.fn()}
          onDragStart={vi.fn()}
          onResize={resize}
          pending={false}
        />
      </NextIntlClientProvider>,
    );
    const handle = screen.getByRole("button", { name: `Adjust ${edge} of Boundary slot` });
    fireEvent.keyDown(handle, { key });
    expect(resize.mock.calls).toEqual(minute === null ? [] : [[slot, date, edge, minute]]);
  },
);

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
    expect(grid.queryByRole("button", { name: /Add slot/ })).not.toBeInTheDocument();
    expect(screen.getByRole("region", { name: view })).toHaveAttribute("tabindex", "0");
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
  const onDragStart = vi.fn();
  const unscheduled = {
    plan: { ...timed, time_mode: "date_only", starts_at: null, duration_minutes: null },
    title: "Read launch notes",
    editable: true,
  } as const;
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
          unscheduled,
          {
            ...unscheduled,
            title: "Canceled memo",
            plan: { ...unscheduled.plan, id: "canceled", canceled_at: date },
          },
        ]}
        canAdd={false}
        onOpen={vi.fn()}
        onAction={vi.fn()}
        onDrop={vi.fn()}
        onDragStart={onDragStart}
        pending={false}
      />
    </NextIntlClientProvider>,
  );
  expect(screen.getByText("All day")).toBeVisible();
  expect(screen.getAllByText("No time", { selector: ":not([hidden])" })).toHaveLength(2);
  expect(screen.getByRole("button", { name: "Out of office" })).toHaveAccessibleDescription(
    "All day · Google Calendar · Changes need review",
  );
  expect(screen.queryByRole("img", { name: /Google Calendar/ })).not.toBeInTheDocument();
  const active = screen.getByRole("button", { name: "Read launch notes" }).closest("[draggable]")!;
  expect(active).toHaveAttribute("draggable", "true");
  expect(active).not.toHaveClass("line-through");
  const canceled = screen
    .getByRole("button", { name: "Canceled memo · Canceled" })
    .closest("[draggable]");
  expect(canceled).toHaveClass("line-through");
  fireEvent.dragStart(active);
  expect(onDragStart).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ type: "dragstart" }),
    unscheduled,
  );
  expect(
    screen.getByRole("button", { name: "Out of office" }).closest("[draggable]"),
  ).toHaveAttribute("draggable", "false");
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
  const ruler = timedArea.parentElement?.querySelector("[aria-hidden='true']");
  expect(ruler).toHaveStyle({ backgroundSize: "100% 3rem" });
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
  expect(shortCard.style.top).toBe(`${(550 / 1440) * 100}%`);
  expect(shortCard.style.height).toBe(`${(20 / 1440) * 100}%`);
  expect(shortCard.style.left).toBe("calc(0% + 2px)");
  expect(shortCard.style.width).toBe("calc(50% - 4px)");
  expect(longCard.style.left).toBe("calc(50% + 2px)");
  expect(longCard).toHaveClass("border-l-amber-700");
  const overnightCard = screen
    .getByText("Overnight slot", { exact: true })
    .closest<HTMLElement>("[draggable]")!;
  expect(overnightCard).toHaveClass("line-through");
  expect(overnightCard.style.height).toBe(`${(15 / 1440) * 100}%`);
  expect(overnightCard.style.width).toBe("calc(100% - 4px)");
  expect(within(overnightCard).getByText("23:45–00:45 · Canceled")).toBeInTheDocument();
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
    function Calendar({ active }: { active: string }) {
      return (
        <NextIntlClientProvider locale="en" timeZone="UTC" messages={messages}>
          <PlanWeekGrid
            days={[date, selected]}
            selected={active}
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
        </NextIntlClientProvider>
      );
    }
    const { rerender, unmount } = render(<Calendar active={selected} />);
    const grid = screen.getByRole("region", { name: "Week calendar" });
    expect(grid.scrollTop).toBe(288);
    expect(observe).toHaveBeenCalledWith(grid);
    const [day, next] = within(grid).getAllByRole("heading", { level: 3 });
    expect([day.textContent, next.textContent]).toEqual(["28 Mon", "29 Tue"]);
    expect(day).toHaveAttribute("aria-current", "date");
    expect(next).not.toHaveAttribute("aria-current");
    expect(day.parentElement?.parentElement).toHaveClass("bg-teal-50/60");
    expect(next.parentElement?.parentElement).not.toHaveClass("bg-teal-50/60");
    const column = next.parentElement!.parentElement!;
    const gutter = column.parentElement!.firstElementChild!;
    Object.defineProperties(grid, {
      clientWidth: { value: 300 },
      scrollWidth: { value: 300, configurable: true },
    });
    Object.defineProperties(column, { offsetLeft: { value: 450 }, clientWidth: { value: 150 } });
    Object.defineProperty(gutter, "clientWidth", { value: 50 });
    resize();
    expect(grid.scrollLeft).toBe(0);
    Object.defineProperty(grid, "scrollWidth", { value: 900 });
    resize();
    expect(grid.scrollLeft).toBe(350);
    const firstColumn = day.parentElement!.parentElement!;
    Object.defineProperties(firstColumn, {
      offsetLeft: { value: 150 },
      clientWidth: { value: 150 },
    });
    vi.stubGlobal("ResizeObserver", undefined);
    rerender(<Calendar active={date} />);
    expect(grid.scrollLeft).toBe(50);
    unmount();
    expect(disconnect).toHaveBeenCalledOnce();
  } finally {
    offset.mockRestore();
    vi.unstubAllGlobals();
  }
});

it("size-matches the date header and hour body to the visible day and overlap counts", () => {
  const fullWeek = [
    date,
    "2028-02-29",
    "2028-03-01",
    "2028-03-02",
    "2028-03-03",
    "2028-03-04",
    "2028-03-05",
  ];
  const slots = [
    { plan: timed, title: "Short task", editable: true },
    { plan: imported, title: "Overlapping meeting", editable: false },
  ];
  function grid(days: readonly string[], overlapping: boolean) {
    return (
      <NextIntlClientProvider locale="en" timeZone="UTC" messages={messages}>
        <PlanWeekGrid
          days={[...days]}
          selected={date}
          today={date}
          slots={overlapping ? slots : slots.slice(0, 1)}
          canAdd={false}
          pending={false}
          onOpen={vi.fn()}
          onAction={vi.fn()}
          onDrop={vi.fn()}
          onDragStart={vi.fn()}
        />
      </NextIntlClientProvider>
    );
  }
  const { rerender } = render(grid([date], true));
  for (const [days, overlapping, template, minimum] of [
    [[date], true, "3.25rem minmax(0,1fr)", ""],
    [fullWeek.slice(0, 5), false, "3.5rem" + " minmax(6.5rem,1fr)".repeat(5), "42rem"],
    [
      fullWeek.slice(0, 5),
      true,
      "3.5rem minmax(14rem,1fr)" + " minmax(6.5rem,1fr)".repeat(4),
      "43.5rem",
    ],
    [fullWeek, true, "3.5rem minmax(14rem,1fr)" + " minmax(6.5rem,1fr)".repeat(6), "57rem"],
  ] as const) {
    rerender(grid(days, overlapping));
    const region = screen.getByRole("region", {
      name: days.length === 1 ? "Day calendar" : "Week calendar",
    });
    const [header, timeline] = Array.from(region.children) as HTMLElement[];
    const body = timeline.firstElementChild as HTMLElement;
    expect([header, body].map(({ style }) => [style.gridTemplateColumns, style.minWidth])).toEqual([
      [template, minimum],
      [template, minimum],
    ]);
    expect(timeline.style.minWidth).toBe(minimum);
    expect(within(header).getAllByRole("heading", { level: 3 })).toHaveLength(days.length);
  }
  const hourLabels = Array.from(screen.getByRole("region").querySelectorAll("[data-hour]"));
  expect(hourLabels.map((hour) => [hour.getAttribute("data-hour"), hour.textContent])).toEqual(
    Array.from({ length: 24 }, (_, hour) => [String(hour), `${String(hour).padStart(2, "0")}:00`]),
  );
});

it("renders a spanning completed calendar slot across dates and preserves its original editor date", () => {
  const completed = {
    ...imported,
    time_mode: "all_day",
    span_days: 2,
    starts_at: null,
    duration_minutes: null,
    location: "Conference room",
    completed_at: `${date}T10:00:00Z`,
  } satisfies TimePlan;
  const onOpen = vi.fn();
  const onDrop = vi.fn();
  render(
    <NextIntlClientProvider locale="en" timeZone="UTC" messages={messages}>
      <PlanWeekGrid
        days={[date, "2028-02-29", "2028-03-01"]}
        selected="2028-02-29"
        today={date}
        slots={[{ plan: completed, title: "Conference", editable: false, color: 4 }]}
        canAdd={false}
        pending={false}
        onOpen={onOpen}
        onAction={vi.fn()}
        onDrop={onDrop}
        onDragStart={vi.fn()}
      />
    </NextIntlClientProvider>,
  );
  const region = screen.getByRole("region", { name: "Week calendar" });
  const calendar = within(region);
  const headers = calendar
    .getAllByRole("heading", { level: 3 })
    .map((node) => node.parentElement!.parentElement!);
  expect(
    headers.map(
      (node) => within(node).queryAllByRole("button", { name: "Conference · Done" }).length,
    ),
  ).toEqual([1, 1, 0]);
  const continuation = within(headers[1]).getByRole("button", { name: "Conference · Done" });
  const card = continuation.closest("[draggable]")!;
  expect(card).toHaveAttribute("draggable", "false");
  expect(card).toHaveClass("border-l-indigo-700");
  expect(card).not.toHaveClass("line-through");
  expect(continuation).toHaveAccessibleDescription(
    "All day · Google Calendar · Changes need review",
  );
  expect(
    within(card as HTMLElement).getByTitle(
      "Conference · All day · Google Calendar · Changes need review · Done",
    ),
  ).toBeVisible();
  fireEvent.click(continuation);
  expect(onOpen).toHaveBeenCalledExactlyOnceWith({ date, plan: completed });
  const foreign = { types: ["text/plain"], dropEffect: "none" };
  expect(fireEvent.dragOver(headers[1], { dataTransfer: foreign })).toBe(true);
  expect(foreign.dropEffect).toBe("none");
  const orbit = { types: ["application/x-orbit-plan"], dropEffect: "none" };
  expect(fireEvent.dragOver(headers[1], { dataTransfer: orbit })).toBe(false);
  fireEvent.drop(headers[1], { dataTransfer: orbit });
  expect(onDrop).toHaveBeenCalledExactlyOnceWith(expect.anything(), "2028-02-29");
});

it("keeps the calendar at the default morning hour until an earlier appointment appears", () => {
  const offset = vi.spyOn(HTMLElement.prototype, "offsetTop", "get").mockImplementation(function (
    this: HTMLElement,
  ) {
    return Number(this.dataset.hour ?? 0) * 48;
  });
  const observe = vi.fn();
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe = observe;
      disconnect() {}
    },
  );
  function day(appointment?: TimePlan, visibleDate = date) {
    return (
      <NextIntlClientProvider locale="en" timeZone="UTC" messages={messages}>
        <PlanWeekGrid
          days={[visibleDate]}
          selected={visibleDate}
          today={date}
          slots={appointment ? [{ plan: appointment, editable: false }] : []}
          canAdd={false}
          pending={false}
          onOpen={vi.fn()}
          onAction={vi.fn()}
          onDrop={vi.fn()}
          onDragStart={vi.fn()}
        />
      </NextIntlClientProvider>
    );
  }
  try {
    const { rerender } = render(day());
    const grid = screen.getByRole("region", { name: "Day calendar" });
    expect(grid.scrollTop).toBe(384);
    expect(observe).not.toHaveBeenCalled();
    rerender(day(timed));
    expect(grid.scrollTop).toBe(384);
    rerender(
      day({
        ...timed,
        starts_at: `${date}T07:45:00Z`,
        duration_minutes: 45,
        location: "Courtroom",
      }),
    );
    expect(grid.scrollTop).toBe(336);
    expect(within(grid).getByText("Task slot")).toHaveStyle({ WebkitLineClamp: "2" });
    expect(within(grid).getByText("Courtroom")).toBeVisible();
    expect(within(grid).getByText("07:45–08:30")).toBeInTheDocument();
    expect(within(grid).queryByRole("button", { name: "Task slot" })).not.toBeInTheDocument();
    rerender(day());
    expect(grid.scrollTop).toBe(384);
    grid.scrollTop = 500;
    rerender(day(undefined, "2028-03-06"));
    expect(grid.scrollTop).toBe(384);
  } finally {
    offset.mockRestore();
    vi.unstubAllGlobals();
  }
});
