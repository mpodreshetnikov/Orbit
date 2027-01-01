import React from "react";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { beforeEach, expect, it, vi } from "vitest";
import type { TimePlan } from "@/hooks/use-time-plans";
import messages from "@/messages/en.json";
import { CalendarSlotBadge, CalendarSlotControls, CalendarSlotWarning } from "./calendar-slot";

const hooks = vi.hoisted(() => ({ settings: vi.fn(), mutate: vi.fn() }));
vi.mock("@/hooks/use-time-calendar", () => ({
  useTimeCalendarSettings: hooks.settings,
  useTimeCalendarMutation: () => ({ mutate: hooks.mutate }),
}));

const text = messages.time.googleCalendar;
const plan = { id: "slot", source: "native", time_mode: "timed", workspace_id: "work" } as TimePlan;
const link = {
  link_id: "link",
  calendar_id: "calendar",
  can_write: true,
  visible_in_view: true,
  state: "synced",
};
const calendar = {
  id: "calendar",
  summary: "Primary calendar",
  account_id: "account",
  state: "active",
  access_role: "writer",
  read_enabled: true,
  is_destination: true,
};

beforeEach(() => {
  hooks.mutate.mockReset();
  hooks.settings.mockReset().mockReturnValue({
    data: {
      calendars: [
        { ...calendar, id: "alternate", is_destination: false, summary: "Alternate calendar" },
        calendar,
        { ...calendar, id: "unread", read_enabled: false },
        { ...calendar, id: "readonly", access_role: "reader" },
        { ...calendar, id: "offline", account_id: "unavailable-account" },
      ],
      accounts: [{ id: "account", access_mode: "read_write", status: "paused" }],
    },
  });
});

function controls(slot: TimePlan, providerEnabled: boolean, onReview?: () => void) {
  return (
    <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
      <CalendarSlotControls plan={slot} providerEnabled={providerEnabled} onReview={onReview} />
    </NextIntlClientProvider>
  );
}

it("exports only allowed calendars, prefers the destination, and disables export when the provider turns off", () => {
  const { rerender } = render(controls(plan, true));
  const select = screen.getByRole("combobox", { name: text.exportCalendar });
  expect(select).toHaveValue("calendar");
  expect(
    within(select)
      .getAllByRole("option")
      .map(({ textContent }) => textContent),
  ).toEqual(["Alternate calendar", "Primary calendar"]);
  fireEvent.change(select, { target: { value: "alternate" } });
  fireEvent.click(screen.getByRole("button", { name: text.exportSlot }));
  expect(hooks.mutate.mock.lastCall?.[0]).toEqual({
    type: "export",
    id: "slot",
    calendarId: "alternate",
  });
  rerender(controls(plan, false));
  expect(screen.queryByRole("button", { name: text.exportSlot })).toBeNull();
  expect(screen.queryByRole("group", { name: text.title })).toBeNull();
});

it.each([{ time_mode: "date_only" }, { deleted_at: "2028-03-01" }, { canceled_at: "2028-03-01" }])(
  "does not export an ineligible native slot",
  (patch) => {
    render(controls({ ...plan, ...patch }, true));
    expect(screen.queryByRole("button", { name: text.exportSlot })).toBeNull();
    expect(screen.queryByRole("group", { name: text.title })).toBeNull();
  },
);

it("keeps imported slots local without exporting or deleting even with write consent", () => {
  const imported = { ...plan, source: "calendar" } as TimePlan;
  const { rerender } = render(controls(imported, true));
  expect(screen.getByRole("group", { name: text.title })).toHaveTextContent(text.onlyOrbit);
  expect(screen.queryByRole("button", { name: text.exportSlot })).toBeNull();
  rerender(controls({ ...imported, calendar: link }, true));
  expect(screen.queryByRole("button", { name: text.deleteGoogle })).toBeNull();
  expect(screen.getByRole("button", { name: text.detach })).toBeEnabled();
});

it("withdraws a destructive confirmation when permissions or availability change", () => {
  const { rerender } = render(controls({ ...plan, calendar: link }, true));
  expect(screen.getByText("Primary calendar")).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: text.deleteGoogle }));
  expect(screen.getByRole("status")).toHaveTextContent(text.confirmDeleteGoogle);
  rerender(controls({ ...plan, calendar: { ...link, can_write: false } }, true));
  expect(screen.queryByRole("status")).toBeNull();
  expect(screen.queryByRole("button", { name: text.deleteGoogle })).toBeNull();
  rerender(controls({ ...plan, calendar: link }, true));
  expect(screen.queryByRole("status")).toBeNull();
  rerender(controls({ ...plan, calendar: { ...link, can_write: false } }, true));
  fireEvent.click(screen.getByRole("button", { name: text.detach }));
  expect(screen.getByRole("status")).toHaveTextContent(text.confirmDetach);
  rerender(controls({ ...plan, calendar: { ...link, can_write: false } }, false));
  expect(screen.queryByRole("status")).toBeNull();
  rerender(controls({ ...plan, calendar: link }, true));
  expect(screen.queryByRole("status")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: text.deleteGoogle }));
  rerender(controls(plan, true));
  expect(screen.getByRole("button", { name: text.exportSlot })).toBeVisible();
  rerender(controls({ ...plan, calendar: link }, true));
  expect(screen.queryByRole("status")).toBeNull();
  expect(hooks.mutate).not.toHaveBeenCalled();
});

it.each([
  [text.detach, "detach", text.confirmDetach],
  [text.deleteGoogle, "delete", text.confirmDeleteGoogle],
] as const)(
  "requires a fresh %s confirmation after the linked event changes",
  (label, action, prompt) => {
    const { rerender } = render(controls({ ...plan, calendar: link }, true));
    fireEvent.click(screen.getByRole("button", { name: label }));
    expect(screen.getByRole("status")).toHaveTextContent(prompt);
    const replacement = { ...link, link_id: "replacement-link" };
    rerender(controls({ ...plan, calendar: replacement }, true));
    expect(screen.queryByRole("status")).toBeNull();
    expect(hooks.mutate).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: label }));
    const review = screen.getByRole("status").parentElement!;
    const confirmation = within(review).getByRole("button", { name: label });
    expect(confirmation).toHaveClass(action === "delete" ? "bg-destructive" : "bg-secondary");
    fireEvent.click(confirmation);
    expect(hooks.mutate.mock.lastCall?.[0]).toEqual({ type: action, id: "replacement-link" });
  },
);

it("reviews a conflict and recreates only a writable external event from its native slot", () => {
  const onReview = vi.fn();
  const { rerender } = render(
    controls({ ...plan, calendar: { ...link, state: "conflict" } }, true, onReview),
  );
  fireEvent.click(screen.getByRole("button", { name: text.reviewConflict }));
  expect(onReview).toHaveBeenCalledOnce();
  expect(screen.queryByRole("button", { name: text.recreate })).toBeNull();
  rerender(controls({ ...plan, calendar: { ...link, state: "conflict" } }, true));
  expect(screen.queryByRole("button", { name: text.reviewConflict })).toBeNull();
  rerender(controls({ ...plan, calendar: { ...link, state: "remote_deleted" } }, true, onReview));
  expect(screen.queryByRole("button", { name: text.reviewConflict })).toBeNull();
  rerender(controls({ ...plan, calendar: { ...link, state: "remote_deleted" } }, true));
  expect(screen.queryByRole("button", { name: text.deleteGoogle })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: text.recreate }));
  expect(hooks.mutate.mock.lastCall?.[0]).toEqual({ type: "recreate", id: "link" });
  rerender(
    controls({ ...plan, source: "calendar", calendar: { ...link, state: "remote_deleted" } }, true),
  );
  expect(screen.queryByRole("button", { name: text.recreate })).toBeNull();
  rerender(
    controls({ ...plan, calendar: { ...link, state: "remote_deleted", can_write: false } }, true),
  );
  expect(screen.queryByRole("button", { name: text.recreate })).toBeNull();
});

it("keeps calendar labels without a duplicate icon and warns only about problematic states", () => {
  function display(slot: TimePlan, hideIcon = true) {
    return (
      <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
        <div data-testid="badge">
          <CalendarSlotBadge plan={slot} hideIcon={hideIcon} />
        </div>
        <div data-testid="warning">
          <CalendarSlotWarning plan={slot} />
        </div>
      </NextIntlClientProvider>
    );
  }
  const { rerender } = render(display(plan));
  expect(screen.queryByText(text.title)).toBeNull();
  expect(screen.getByTestId("badge")).toBeEmptyDOMElement();
  expect(screen.getByTestId("warning")).toBeEmptyDOMElement();
  rerender(display({ ...plan, source: "calendar" }));
  expect(screen.getByText(text.title).querySelector("svg")).toBeNull();
  rerender(display({ ...plan, source: "calendar" }, false));
  expect(screen.getByText(text.title).querySelector("svg")).toHaveAttribute("aria-hidden", "true");
  for (const state of ["conflict", "error", "remote_deleted"]) {
    rerender(display({ ...plan, calendar: { ...link, state } }));
    expect(screen.getByTestId("warning").querySelector("svg")).toHaveAttribute(
      "aria-hidden",
      "true",
    );
  }
  rerender(display({ ...plan, calendar: link }));
  expect(screen.getByTestId("warning")).toBeEmptyDOMElement();
});
