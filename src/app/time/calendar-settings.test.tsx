import React from "react";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { beforeEach, expect, it, vi } from "vitest";
import type { TimeWorkspace } from "@/hooks/use-time-workspace";
import messages from "@/messages/en.json";
import russian from "@/messages/ru.json";
import { CalendarSettingsDialog, calendarFeedback } from "./calendar-settings";

const io = vi.hoisted(() => ({
  settings: vi.fn(),
  mutate: vi.fn(),
  connect: vi.fn(),
  reset: vi.fn(),
}));
vi.mock("@/hooks/use-time-calendar", () => ({
  useTimeCalendarSettings: io.settings,
  useTimeCalendarMutation: () => ({ mutate: io.mutate, reset: io.reset }),
  useTimeCalendarConnect: () => ({ mutate: io.connect, reset: io.reset }),
}));

const data = {
  workspace: { id: "workspace" },
  me: { id: "member" },
  teams: [{ id: "team", name: "Home" }],
  links: [{ team_id: "team", member_id: "member" }],
} as TimeWorkspace;

const account = {
  id: "account",
  label: "calendar@example.test",
  access_mode: "read_write",
  status: "active",
  settings: {
    export_default: "meetings",
    export_title_mode: "generic",
    agent_read: "busy",
    backfill_days: 30,
    export_horizon_days: 30,
    import_declined: false,
  },
};
const calendar = {
  id: "calendar",
  account_id: "account",
  summary: "Personal calendar",
  team_id: "team",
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

function show(enabled = true, locale: "en" | "ru" = "en") {
  render(
    <NextIntlClientProvider
      locale={locale}
      timeZone="UTC"
      messages={locale === "ru" ? russian : messages}
    >
      <CalendarSettingsDialog data={data} enabled={enabled} onClose={vi.fn()} />
    </NextIntlClientProvider>,
  );
  return userEvent.setup();
}

beforeEach(() => {
  io.mutate.mockClear();
  io.connect.mockClear();
  io.settings.mockReturnValue({
    data: { accounts: [account], calendars: [calendar], attention: [] },
  });
});

it("gates Google consent when sync is unavailable", () => {
  show(false);
  expect(screen.getByText(/Google Calendar sync is unavailable/)).toBeVisible();
  expect(screen.queryByRole("button", { name: "Connect Google Calendar" })).toBeNull();
});

it("opens Google consent in the explicitly chosen mode", async () => {
  io.settings.mockReturnValue({ data: { accounts: [], calendars: [], attention: [] } });
  const user = show();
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
