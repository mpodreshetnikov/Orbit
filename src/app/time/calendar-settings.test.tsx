import React from "react";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { beforeEach, expect, it, vi } from "vitest";
import type { CalendarAccount, GoogleCalendar } from "@/hooks/use-time-calendar";
import type { TimeWorkspace } from "@/hooks/use-time-workspace";
import messages from "@/messages/en.json";
import russian from "@/messages/ru.json";
import { CalendarSettingsDialog, calendarFeedback } from "./calendar-settings";

const io = vi.hoisted(() => ({
  settings: vi.fn(),
  mutate: vi.fn(),
  connect: vi.fn(),
  reset: vi.fn(),
  writeState: vi.fn(),
  connectState: vi.fn(),
}));
vi.mock("@/hooks/use-time-calendar", () => ({
  useTimeCalendarSettings: io.settings,
  useTimeCalendarMutation: () => ({ mutate: io.mutate, reset: io.reset, ...io.writeState() }),
  useTimeCalendarConnect: () => ({ mutate: io.connect, reset: io.reset, ...io.connectState() }),
}));

const data = {
  workspace: { id: "workspace" },
  me: { id: "member" },
  teams: [{ id: "team", name: "Home" }],
  links: [{ team_id: "team", member_id: "member" }],
} as TimeWorkspace;

const account: CalendarAccount = {
  id: "account",
  label: "calendar@example.test",
  access_mode: "read_write",
  status: "active",
  last_success_at: null,
  settings: {
    export_default: "meetings",
    export_title_mode: "generic",
    agent_read: "busy",
    backfill_days: 30,
    export_horizon_days: 30,
    import_declined: false,
  },
};
const calendar: GoogleCalendar = {
  id: "calendar",
  account_id: "account",
  summary: "Personal calendar",
  team_id: "team",
  color_index: 0,
  state: "active",
  access_role: "owner",
  is_primary: true,
  is_reference: false,
  read_enabled: true,
  is_destination: false,
  share_mode: "private",
  visible_in_view: true,
  remind_for_imported: true,
};

function show(
  enabled = true,
  locale: "en" | "ru" = "en",
  props: Partial<React.ComponentProps<typeof CalendarSettingsDialog>> = {},
) {
  render(
    <NextIntlClientProvider
      locale={locale}
      timeZone="UTC"
      messages={locale === "ru" ? russian : messages}
    >
      <CalendarSettingsDialog data={data} enabled={enabled} onClose={vi.fn()} {...props} />
    </NextIntlClientProvider>,
  );
  return userEvent.setup();
}

beforeEach(() => {
  io.mutate.mockReset();
  io.connect.mockReset();
  io.reset.mockClear();
  io.writeState.mockReset().mockReturnValue({});
  io.connectState.mockReset().mockReturnValue({});
  io.settings.mockReturnValue({
    data: { accounts: [account], calendars: [calendar], attention: [] },
  });
});

const labels = messages.time.googleCalendar;

it("keeps calendar accounts and their rosters isolated and limits consent to three accounts", () => {
  const personal = { ...account, access_mode: "read_only" };
  const paused = {
    ...account,
    id: "paused",
    label: "paused@example.test",
    status: "paused",
    access_mode: "read_only",
  };
  const disconnected = {
    ...account,
    id: "blocked",
    label: "blocked@example.test",
    status: "blocked_by_admin",
  };
  io.settings.mockReturnValue({
    data: {
      accounts: [personal, paused, disconnected],
      calendars: [
        calendar,
        { ...calendar, id: "work", account_id: "paused", summary: "Work calendar" },
      ],
      attention: [],
    },
  });
  show();
  const activeSection = within(screen.getByRole("region", { name: account.label }));
  const pausedSection = within(screen.getByRole("region", { name: paused.label }));
  const blockedSection = within(screen.getByRole("region", { name: disconnected.label }));
  expect(
    activeSection.getByText("Personal calendar", { selector: "summary > span" }),
  ).toBeVisible();
  expect(activeSection.queryByText("Work calendar", { selector: "summary > span" })).toBeNull();
  expect(pausedSection.getByText("Work calendar", { selector: "summary > span" })).toBeVisible();
  expect(blockedSection.getByText(labels.emptyRoster)).toBeVisible();
  expect(screen.queryByRole("button", { name: labels.addAccount })).toBeNull();
  expect(activeSection.queryByRole("button", { name: labels.resume })).toBeNull();
  expect(pausedSection.queryByRole("button", { name: labels.syncNow })).toBeNull();
  expect(pausedSection.queryByRole("button", { name: labels.pause })).toBeNull();
  expect(pausedSection.getByRole("button", { name: labels.upgrade })).toBeEnabled();
  expect(blockedSection.queryByRole("button", { name: labels.upgrade })).toBeNull();
  fireEvent.click(blockedSection.getByRole("button", { name: labels.reconnect }));
  expect(io.connect).toHaveBeenLastCalledWith({ accessMode: "read_write", accountId: "blocked" });
  fireEvent.click(activeSection.getByRole("button", { name: labels.upgrade }));
  expect(io.connect).toHaveBeenLastCalledWith({ accessMode: "read_write", accountId: account.id });
  fireEvent.click(pausedSection.getByRole("button", { name: labels.resume }));
  expect(io.mutate.mock.lastCall?.[0]).toEqual({ type: "resume", id: paused.id });
});

it("keeps consent and sync actions available only for eligible accounts", () => {
  const writable = { ...account, last_success_at: "2027-01-03T17:05:00Z" };
  const suspended = {
    ...account,
    id: "suspended",
    label: "suspended@example.test",
    access_mode: "read_only",
    status: "suspended",
  };
  io.settings.mockReturnValue({
    data: { accounts: [writable, suspended], calendars: [], attention: [] },
  });
  show();
  const current = within(screen.getByRole("region", { name: writable.label }));
  expect(current.getByRole("button", { name: labels.syncNow })).toBeEnabled();
  expect(current.queryByRole("button", { name: labels.upgrade })).toBeNull();
  expect(current.getByText("Last synced Jan 3, 2027, 5:05 PM")).toBeVisible();
  const inactive = within(screen.getByRole("region", { name: suspended.label }));
  expect(inactive.getByText(labels.accountStatus.suspended)).toBeVisible();
  expect(inactive.queryByRole("button", { name: labels.syncNow })).toBeNull();
  expect(inactive.queryByRole("button", { name: labels.upgrade })).toBeNull();
  expect(inactive.queryByText(/^Last synced/)).toBeNull();
});

it("reports queued sync when resuming a paused account succeeds", () => {
  io.settings.mockReturnValue({
    data: { accounts: [{ ...account, status: "paused" }], calendars: [], attention: [] },
  });
  io.mutate.mockImplementation((_action, { onSuccess }) => onSuccess());
  show();
  fireEvent.click(screen.getByRole("button", { name: labels.resume }));
  expect(io.mutate.mock.lastCall?.[0]).toEqual({ type: "resume", id: account.id });
  expect(screen.getByRole("status")).toHaveTextContent(labels.syncQueued);
});

it.each(["needs_reauth", "insufficient_scope", "blocked_by_admin"] as const)(
  "offers a reconnect without changing access for an account in %s",
  (status) => {
    io.settings.mockReturnValue({
      data: {
        accounts: [{ ...account, access_mode: "read_only", status }],
        calendars: [],
        attention: [],
      },
    });
    show();
    expect(screen.queryByRole("button", { name: labels.pause })).toBeNull();
    expect(screen.queryByRole("button", { name: labels.upgrade })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: labels.reconnect }));
    expect(io.connect).toHaveBeenCalledWith({ accessMode: "read_only", accountId: account.id });
  },
);

it("lets an existing account holder start a separate read-only consent flow", () => {
  show();
  expect(screen.queryByRole("combobox", { name: labels.access })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: labels.addAccount }));
  expect(screen.getByRole("combobox", { name: labels.access })).toHaveValue("read_only");
  fireEvent.click(screen.getByRole("button", { name: labels.connect }));
  expect(io.connect).toHaveBeenCalledWith({ accessMode: "read_only", accountId: undefined });
});

it("offers only active imported writer calendars and can clear the destination", () => {
  const chosen = { ...calendar, is_destination: true };
  const roster = [
    chosen,
    { ...calendar, id: "writer", summary: "Work", access_role: "writer" },
    { ...calendar, id: "reader", summary: "Reader", access_role: "reader" },
    { ...calendar, id: "off", summary: "Disabled", read_enabled: false },
    { ...calendar, id: "lost", summary: "Lost", state: "unavailable" },
  ];
  io.settings.mockReturnValue({
    data: {
      accounts: [account],
      calendars: roster,
      attention: [],
    },
  });
  show();
  fireEvent.click(screen.getByText(labels.accountOptions));
  const destination = screen.getByRole("combobox", { name: labels.destination });
  expect(destination).toHaveValue(calendar.id);
  expect(
    within(destination)
      .getAllByRole("option")
      .map(({ textContent }) => textContent),
  ).toEqual([labels.noDestination, calendar.summary, "Work"]);
  fireEvent.change(destination, { target: { value: "" } });
  expect(io.mutate.mock.lastCall?.[0]).toEqual({
    type: "calendar",
    id: calendar.id,
    patch: { is_destination: false },
  });
});

function showPreferences() {
  io.settings.mockReturnValue({
    data: {
      accounts: [
        {
          ...account,
          settings: { ...account.settings, backfill_days: 45, export_horizon_days: 60 },
        },
      ],
      calendars: [calendar],
      attention: [],
    },
  });
  show();
  fireEvent.click(screen.getByText(labels.accountOptions));
}

function changePreference(label: string, value: string) {
  fireEvent.change(screen.getByRole("combobox", { name: label }), { target: { value } });
}

function preferenceOptions(label: string) {
  return within(screen.getByRole("combobox", { name: label }))
    .getAllByRole<HTMLOptionElement>("option")
    .map(({ value, textContent }) => [value, textContent]);
}

it("sends agent access, history, and declined-event preferences independently", () => {
  showPreferences();
  expect(preferenceOptions(labels.agentAccess)).toEqual([
    ["off", labels.agentMode.off],
    ["busy", labels.agentMode.busy],
    ["details", labels.agentMode.details],
  ]);
  expect(preferenceOptions(labels.importHistory)).toEqual([
    ["0", "None"],
    ["30", "30 days"],
    ["45", "45 days"],
    ["90", "90 days"],
    ["365", "365 days"],
  ]);
  changePreference(labels.agentAccess, "details");
  changePreference(labels.importHistory, "90");
  fireEvent.click(screen.getByRole("checkbox", { name: labels.importDeclined }));
  expect(io.mutate.mock.calls.map(([action]) => action)).toEqual([
    ...[{ agent_read: "details" }, { backfill_days: 90 }, { import_declined: true }].map(
      (patch) => ({ type: "account", id: account.id, patch }),
    ),
  ]);
});

it("sends the export mode, titles, and horizon preferences independently", () => {
  showPreferences();
  expect(preferenceOptions(labels.automaticExport)).toEqual([
    ["none", labels.exportMode.none],
    ["meetings", labels.exportMode.meetings],
    ["all_timed", labels.exportMode.all_timed],
  ]);
  expect(preferenceOptions(labels.exportTitles)).toEqual([
    ["generic", labels.titleMode.generic],
    ["full", labels.titleMode.full],
  ]);
  expect(preferenceOptions(labels.exportHorizon)).toEqual([
    ["7", "7 days"],
    ["14", "14 days"],
    ["30", "30 days"],
    ["60", "60 days"],
    ["90", "90 days"],
  ]);
  changePreference(labels.automaticExport, "all_timed");
  changePreference(labels.exportTitles, "full");
  changePreference(labels.exportHorizon, "90");
  expect(io.mutate.mock.calls.map(([action]) => action)).toEqual([
    ...[
      { export_default: "all_timed" },
      { export_title_mode: "full" },
      { export_horizon_days: 90 },
    ].map((patch) => ({ type: "account", id: account.id, patch })),
  ]);
});

it("limits import destinations to active teams the member actually joined", () => {
  show(true, "en", {
    data: {
      ...data,
      teams: [
        ...data.teams,
        { id: "guest-team", name: "Other people's team" },
        { id: "archived-team", name: "Archived", archived_at: "2027-01-01" },
        { id: "second-team", name: "Second" },
      ] as TimeWorkspace["teams"],
      links: [
        ...data.links,
        { team_id: "guest-team", member_id: "other" },
        { team_id: "archived-team", member_id: "member" },
        { team_id: "second-team", member_id: "member" },
      ] as TimeWorkspace["links"],
    },
  });
  fireEvent.click(screen.getByText(calendar.summary, { selector: "summary > span" }));
  const teamSelect = screen.getByRole("combobox", { name: labels.importTeam });
  expect(
    within(teamSelect)
      .getAllByRole("option")
      .map(({ textContent }) => textContent),
  ).toEqual(["Home", "Second"]);
  fireEvent.change(teamSelect, { target: { value: "second-team" } });
  expect(io.mutate.mock.lastCall?.[0]).toEqual({
    type: "calendar",
    id: calendar.id,
    patch: { team_id: "second-team" },
  });
});

it.each([
  [
    { is_primary: true, is_reference: true, is_destination: true },
    "Primary · Reference calendar · Export destination · Import on",
    labels.roles.owner,
    true,
  ],
  [{ is_primary: false, read_enabled: false }, "Import off", labels.roles.owner, true],
  [
    { access_role: "free_busy_reader", is_primary: false },
    "Import off",
    labels.roles.free_busy_reader,
    false,
  ],
  [{ state: "unavailable", is_primary: false }, "Import off", labels.calendarUnavailable, false],
] as const)(
  "shows the roster status and editability for %j",
  (overrides, badges, role, editable) => {
    io.settings.mockReturnValue({
      data: { accounts: [account], calendars: [{ ...calendar, ...overrides }], attention: [] },
    });
    show();
    expect(screen.getByText(badges)).toBeVisible();
    fireEvent.click(screen.getByText(calendar.summary, { selector: "summary > span" }));
    expect(screen.getByText(role)).toBeVisible();
    const importEvents = screen.getByRole("checkbox", { name: labels.readEvents });
    expect(importEvents.matches(":disabled")).toBe(!editable);
  },
);

it("keeps an unavailable team selected while calendar privacy and planner settings change", () => {
  io.settings.mockReturnValue({
    data: {
      accounts: [account],
      calendars: [{ ...calendar, team_id: "old-team" }],
      attention: [],
    },
  });
  show();
  fireEvent.click(screen.getByText(calendar.summary, { selector: "summary > span" }));
  expect(screen.getByRole("combobox", { name: labels.importTeam })).toHaveValue("old-team");
  expect(preferenceOptions(labels.importTeam)).toEqual([
    ["old-team", labels.unavailableTeam],
    ["team", "Home"],
  ]);
  expect(preferenceOptions(labels.privacy)).toEqual([
    ["private", labels.sharing.private],
    ["busy", labels.sharing.busy],
    ["details", labels.sharing.details],
  ]);
  changePreference(labels.privacy, "busy");
  fireEvent.click(screen.getByRole("checkbox", { name: labels.visibleInPlanner }));
  fireEvent.click(screen.getByRole("checkbox", { name: labels.remindImported }));
  expect(io.mutate.mock.calls.map(([action]) => action)).toEqual([
    { type: "calendar", id: calendar.id, patch: { share_mode: "busy" } },
    { type: "calendar", id: calendar.id, patch: { visible_in_view: false } },
    { type: "calendar", id: calendar.id, patch: { remind_for_imported: false } },
  ]);
});

it("focuses confirmation, clears canceled choices, and reports only queued sync actions", () => {
  const onClose = vi.fn();
  show(true, "en", { onClose, feedback: "connected" });
  expect(screen.getByRole("status")).toHaveTextContent(labels.feedback.connected);
  expect(screen.queryByRole("alert")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: labels.syncNow }));
  expect(screen.queryByText(labels.syncQueued)).toBeNull();
  act(() => io.mutate.mock.lastCall?.[1].onSuccess());
  expect(screen.getByText(labels.syncQueued)).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: labels.pause }));
  expect(screen.queryByText(labels.syncQueued)).toBeNull();
  act(() => io.mutate.mock.lastCall?.[1].onSuccess());
  expect(screen.queryByText(labels.syncQueued)).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: labels.disconnect }));
  const review = screen.getByRole("region", { name: labels.confirmation });
  expect(review).toHaveFocus();
  expect(review).toHaveAttribute("tabindex", "-1");
  expect(
    within(review).getByRole("heading", { name: `Disconnect ${account.label}?` }),
  ).toBeVisible();
  fireEvent.click(within(review).getByRole("checkbox", { name: labels.keepImported }));
  fireEvent.click(within(review).getByRole("button", { name: messages.common.cancel }));
  expect(screen.queryByRole("region", { name: labels.confirmation })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: labels.disconnect }));
  const next = within(screen.getByRole("region", { name: labels.confirmation }));
  expect(next.getByRole("checkbox", { name: labels.keepImported })).not.toBeChecked();
  fireEvent.click(next.getByRole("button", { name: labels.disconnect }));
  act(() => io.mutate.mock.lastCall?.[1].onSuccess());
  expect(io.mutate.mock.calls.map(([action]) => action)).toEqual([
    { type: "sync", id: account.id },
    { type: "pause", id: account.id },
    { type: "disconnect", id: account.id, keep: false },
  ]);
  expect(screen.queryByRole("region", { name: labels.confirmation })).toBeNull();
  fireEvent.keyDown(document, { key: "Escape" });
  expect(onClose).toHaveBeenCalledOnce();
});

it.each([
  [true, labels.connectError],
  [false, labels.saveError],
] as const)(
  "disables mutation controls and reports the relevant pending failure",
  (connectError, message) => {
    io.connectState.mockReturnValue({ isError: connectError, isPending: connectError });
    io.writeState.mockReturnValue({ isError: !connectError, isPending: !connectError });
    show(true, "en", { feedback: "denied" });
    expect(screen.getByText(labels.feedback.denied)).toHaveAttribute("role", "alert");
    expect(screen.getByText(message)).toHaveAttribute("role", "alert");
    expect(screen.getByRole("button", { name: labels.syncNow })).toBeDisabled();
  },
);

it("gates Google consent when sync is unavailable", () => {
  show(false);
  expect(screen.getByText(/Google Calendar sync is unavailable/)).toBeVisible();
  expect(screen.queryByRole("button", { name: "Connect Google Calendar" })).toBeNull();
});

it("opens Google consent in the explicitly chosen mode", async () => {
  io.settings.mockReturnValue({
    data: {
      accounts: [],
      calendars: [],
      attention: [{ id: calendar.id, calendar_id: calendar.id, state: "held", held_count: 7 }],
    },
  });
  const user = show();
  expect(screen.queryByRole("heading", { name: labels.attention })).toBeNull();
  expect(screen.queryByRole("button", { name: labels.applyDeletions })).toBeNull();
  const access = screen.getByRole("combobox", { name: "Google access" });
  expect(access).toHaveValue("read_only");
  await user.selectOptions(access, "read_write");
  expect(access).toHaveValue("read_write");
  await user.click(screen.getByRole("button", { name: "Connect Google Calendar" }));
  expect(io.connect).toHaveBeenCalledWith({ accessMode: "read_write", accountId: undefined });
});

it("requires an explicit destination and confirms whether to keep imports before stopping reading", async () => {
  const user = show();
  await user.click(screen.getByText("Import and export settings"));
  const destination = screen.getByRole("combobox", { name: "Export destination" });
  expect(destination).toHaveValue("");
  fireEvent.change(destination, { target: { value: "" } });
  expect(io.mutate).not.toHaveBeenCalled();
  await user.selectOptions(destination, "calendar");
  expect(io.mutate.mock.calls[0][0]).toEqual({
    type: "calendar",
    id: "calendar",
    patch: { is_destination: true },
  });
  await user.click(screen.getByText("Personal calendar", { selector: "summary > span" }));
  await user.click(screen.getByRole("checkbox", { name: "Import events" }));
  expect(io.mutate).toHaveBeenCalledOnce();
  const review = within(screen.getByRole("region", { name: "Review calendar change" }));
  expect(review.getByRole("heading", { name: "Stop importing Personal calendar?" })).toBeVisible();
  await user.click(
    review.getByRole("checkbox", { name: "Keep imported events as local meetings" }),
  );
  await user.click(review.getByRole("button", { name: "Stop importing" }));
  expect(io.mutate.mock.calls[1][0]).toEqual({
    type: "calendar",
    id: "calendar",
    patch: { read_enabled: false, keep_imported: true },
  });
});

it("requires confirmation before applying the held Google deletions", async () => {
  io.settings.mockReturnValue({
    data: {
      accounts: [account],
      calendars: [calendar],
      attention: [
        {
          id: "calendar",
          calendar_id: "calendar",
          state: "held",
          held_count: 7,
          title: "Personal calendar",
        },
      ],
    },
  });
  const user = show();
  expect(screen.getByText(/Google reported 7 deletions/)).toBeVisible();
  await user.click(screen.getByRole("button", { name: "Apply Google deletions" }));
  expect(io.mutate).not.toHaveBeenCalled();
  await user.click(screen.getByRole("button", { name: "Apply Google deletions" }));
  expect(io.mutate.mock.calls[0][0]).toEqual({ type: "deletions", id: "calendar", apply: true });
});

it("recognizes only known feedback from the Calendar callback", () => {
  expect(calendarFeedback("?section=planner&calendar=insufficient_scope")).toBe(
    "insufficient_scope",
  );
  expect(calendarFeedback("?section=planner&calendar=anything")).toBeUndefined();
});

it("explains how to retry a changed Google event and recover from other sync errors in Russian", () => {
  io.settings.mockReturnValue({
    data: {
      accounts: [account],
      calendars: [calendar],
      attention: [
        {
          id: "changed",
          title: "Changed event",
          plan_id: "changed-slot",
          calendar_id: "calendar",
          state: "error",
          error_code: "precondition_failed",
        },
        {
          id: "failed",
          title: "Failed event",
          plan_id: "failed-slot",
          calendar_id: "calendar",
          state: "error",
          error_code: "provider_error",
        },
      ],
    },
  });
  show(true, "ru");
  expect(screen.getByText(/Событие изменилось.*подтвердите изменение ещё раз/)).toBeVisible();
  expect(screen.getByText(/Проверьте подключение.*Оставить только в Orbit/)).toBeVisible();
});

it("retries roster failure without issuing a calendar mutation", () => {
  const refetch = vi.fn();
  io.settings.mockReturnValue({ isError: true, refetch });
  show();
  expect(screen.getByRole("alert")).toHaveTextContent(labels.loadError);
  fireEvent.click(screen.getByRole("button", { name: messages.common.retry }));
  expect(refetch).toHaveBeenCalledOnce();
  expect(io.mutate).not.toHaveBeenCalled();
});

it("resumes reading a disabled calendar without changing its other settings", () => {
  io.settings.mockReturnValue({
    data: { accounts: [account], calendars: [{ ...calendar, read_enabled: false }], attention: [] },
  });
  show();
  fireEvent.click(screen.getByText("Personal calendar", { selector: "summary > span" }));
  const read = screen.getByRole("checkbox", { name: labels.readEvents });
  expect(read).not.toBeChecked();
  fireEvent.click(read);
  expect(io.mutate.mock.calls.map(([request]) => request)).toEqual([
    { type: "calendar", id: calendar.id, patch: { read_enabled: true } },
  ]);
});
