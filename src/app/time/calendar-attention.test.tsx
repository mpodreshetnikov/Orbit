import React from "react";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { expect, it, vi } from "vitest";
import type { CalendarAccount, CalendarAttention, GoogleCalendar } from "@/hooks/use-time-calendar";
import messages from "@/messages/en.json";
import { CalendarAttentionList } from "./calendar-attention";

const text = messages.time.googleCalendar;
const account = { id: "owner", access_mode: "read_write" } as CalendarAccount;
const calendar = {
  id: "calendar",
  account_id: account.id,
  access_role: "writer",
} as GoogleCalendar;
const base: CalendarAttention = {
  id: "conflict",
  plan_id: "plan",
  calendar_id: calendar.id,
  state: "conflict",
  title: "Budget review",
  held_count: null,
  error_code: null,
  conflict: {
    groups: ["title", "time", "notes"],
    remote: {
      title: "Review moved",
      start: "2028-02-29",
      end: "2028-03-01T10:00:00Z",
    },
  },
};

function show(entries: CalendarAttention[], calendars = [calendar], accounts = [account]) {
  const run = vi.fn();
  render(
    <NextIntlClientProvider locale="en" messages={messages} timeZone="Pacific/Honolulu">
      <CalendarAttentionList
        entries={entries}
        calendars={calendars}
        accounts={accounts}
        run={run}
      />
    </NextIntlClientProvider>,
  );
  return run;
}

it("shows only the unresolved groups and keeps a civil all-day date in its own day", () => {
  const run = show(
    [base],
    [{ ...calendar, id: "earlier", access_role: "reader" }, calendar],
    [{ ...account, id: "unrelated", access_mode: "read_only" }, account],
  );
  expect(screen.queryByText(text.slotSyncErrorHint)).not.toBeInTheDocument();
  expect(screen.getByText("Orbit: Budget review")).toBeVisible();
  expect(screen.getByText("Google: Review moved")).toBeVisible();
  expect(screen.getByText(/Google: Feb 29, 2028 – Mar 1, 2028.*12:00 AM/)).toBeVisible();
  expect(screen.getByText(`Google: ${text.emptyValue}`)).toBeVisible();
  const time = screen.getByRole("heading", { name: text.groups.time }).closest("section")!;
  fireEvent.click(within(time).getByRole("button", { name: text.keepOrbit }));
  expect(run).toHaveBeenLastCalledWith({
    type: "conflict",
    id: base.id,
    group: "time",
    choice: "orbit",
  });
  fireEvent.click(within(time).getByRole("button", { name: text.useGoogle }));
  expect(run).toHaveBeenLastCalledWith({
    type: "conflict",
    id: base.id,
    group: "time",
    choice: "google",
  });
});

it.each([
  [
    "the owning account is read-only",
    [calendar],
    [
      { ...account, access_mode: "read_only" },
      { ...account, id: "other" },
    ],
  ],
  ["the calendar grants Reader access", [{ ...calendar, access_role: "reader" }], [account]],
  ["only another calendar grants Writer access", [{ ...calendar, id: "other" }], [account]],
  ["the calendar is missing", [], [account]],
] as const)("does not offer an Orbit overwrite when %s", (_label, calendars, accounts) => {
  show(
    [
      {
        ...base,
        conflict: { groups: ["time"], remote: { start: "2028-13-01", end: "2028-02-31" } },
      },
    ],
    [...calendars],
    [...accounts],
  );
  expect(screen.getByText(`Google: ${text.emptyValue}`)).toBeVisible();
  expect(screen.queryByRole("button", { name: text.keepOrbit })).toBeNull();
  expect(screen.getByRole("button", { name: text.useGoogle })).toBeEnabled();
});

it("does not interpret a malformed all-day value as a local timestamp", () => {
  show([
    {
      ...base,
      conflict: { groups: ["time"], remote: { start: "02/29/2028", end: "2028-03-01" } },
    },
  ]);
  expect(screen.getByText("Google: Mar 1, 2028")).toBeVisible();
  expect(screen.getByRole("button", { name: text.useGoogle })).toBeEnabled();
});

it("keeps conflict review readable with missing or non-text remote values", () => {
  const run = show([
    { ...base, title: null, conflict: { groups: ["time", "location"] } },
    {
      ...base,
      id: "invalid-values",
      title: "Unavailable dates",
      conflict: { groups: ["time"], remote: { start: 17, end: "2028-03-01T99:00:00Z" } },
    },
    { ...base, id: "missing-details", title: "Unavailable details", conflict: null },
  ]);
  const missing = within(
    screen.getByRole("heading", { name: text.untitledEvent }).closest("article")!,
  );
  expect(missing.getAllByText(`Google: ${text.emptyValue}`)).toHaveLength(2);
  expect(missing.queryByText(/^Orbit:/)).not.toBeInTheDocument();
  const invalid = within(
    screen.getByRole("heading", { name: "Unavailable dates" }).closest("article")!,
  );
  expect(invalid.getByText(`Google: ${text.emptyValue}`)).toBeVisible();
  const unavailable = within(
    screen.getByRole("heading", { name: "Unavailable details" }).closest("article")!,
  );
  expect(unavailable.getByText(text.linkState.conflict)).toBeVisible();
  expect(unavailable.queryByRole("button")).not.toBeInTheDocument();
  const location = within(
    missing.getByRole("heading", { name: text.groups.location }).closest("section")!,
  );
  fireEvent.click(location.getByRole("button", { name: text.useGoogle }));
  expect(run).toHaveBeenCalledExactlyOnceWith({
    type: "conflict",
    id: base.id,
    group: "location",
    choice: "google",
  });
});

it("distinguishes slot and account errors and keeps a detached Orbit slot intact", () => {
  const run = show([
    { ...base, id: "slot", title: "Slot problem", state: "error", error_code: "provider_error" },
    {
      ...base,
      id: "account",
      title: "Account problem",
      plan_id: null,
      state: "error",
      error_code: null,
    },
    {
      ...base,
      id: "gone",
      title: "Removed upstream",
      state: "remote_deleted",
      error_code: "precondition_failed",
    },
    {
      ...base,
      id: "missing-plan",
      state: "remote_deleted",
      plan_id: null,
      error_code: "provider_error",
    },
  ]);
  const slot = within(screen.getByRole("heading", { name: "Slot problem" }).closest("article")!);
  const account = within(
    screen.getByRole("heading", { name: "Account problem" }).closest("article")!,
  );
  const deleted = within(
    screen.getByRole("heading", { name: "Removed upstream" }).closest("article")!,
  );
  expect(slot.getByText(text.slotSyncErrorHint)).toBeVisible();
  expect(account.getByText(text.syncErrorHint)).toBeVisible();
  expect(deleted.getByText(text.changedInGoogleHint)).toBeVisible();
  expect(deleted.queryByText(text.slotSyncErrorHint)).not.toBeInTheDocument();
  expect(screen.getAllByText(text.syncErrorHint)).toHaveLength(2);
  expect(screen.queryByRole("heading", { name: text.groups.title })).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: text.applyDeletions })).not.toBeInTheDocument();
  fireEvent.click(deleted.getByRole("button", { name: text.detach }));
  expect(run).toHaveBeenCalledWith({ type: "detach", id: "gone" });
});

it("cancels a held deletion confirmation before offering a distinct dismissal", () => {
  const run = show([{ ...base, state: "held", held_count: 7, plan_id: null }]);
  expect(screen.getByText(/Google reported 7 deletions/)).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: text.applyDeletions }));
  expect(screen.getByRole("status")).toHaveTextContent(text.confirmApplyDeletions);
  fireEvent.click(screen.getByRole("button", { name: messages.common.cancel }));
  expect(screen.queryByRole("status")).toBeNull();
  expect(run).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: text.dismissDeletions }));
  expect(run).toHaveBeenCalledWith({ type: "deletions", id: calendar.id, apply: false });
});

it("keeps held deletion application separate from showing the confirmation", () => {
  const run = show([
    {
      ...base,
      title: null,
      conflict: null,
      state: "held",
      held_count: null,
      plan_id: null,
    },
  ]);
  expect(screen.getByRole("heading", { name: text.untitledEvent })).toBeVisible();
  expect(screen.getByText(/^Google reported 0 deletions\./)).toBeVisible();
  const apply = screen.getByRole("button", { name: text.applyDeletions });
  fireEvent.click(apply);
  expect(screen.getByRole("status")).toHaveTextContent(text.confirmApplyDeletions);
  expect(run).not.toHaveBeenCalled();
  fireEvent.click(apply);
  expect(run).toHaveBeenCalledExactlyOnceWith({ type: "deletions", id: calendar.id, apply: true });
});

it("does not render a warning section when there are no sync issues", () => {
  show([]);
  expect(screen.queryByRole("heading", { name: text.attention })).toBeNull();
});
