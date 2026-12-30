import { describe, expect, it } from "vitest";
import type { CalendarAccount, GoogleCalendar } from "@/hooks/use-time-calendar";
import {
  calendarDates,
  calendarWindow,
  googleRangeCalendars,
  parseCalendarView,
  shiftCalendarPeriod,
} from "./week-calendar-model";

it("lays out six Monday-first weeks including a leap date and neighboring month cells", () => {
  const days = calendarDates("month", "2028-02-29");
  expect(days).toHaveLength(42);
  expect(days[0]).toBe("2028-01-31");
  expect(days[29]).toBe("2028-02-29");
  expect(days.at(-1)).toBe("2028-03-12");
  expect(calendarWindow("month", "2028-02-29", days)).toEqual({
    from: "2028-02-01",
    to: "2028-02-29",
  });
});

it("moves by the view’s period and clamps a date to the destination month", () => {
  expect(shiftCalendarPeriod("month", "2028-01-31", 1)).toBe("2028-02-29");
  expect(shiftCalendarPeriod("month", "2028-03-31", -1)).toBe("2028-02-29");
  expect(shiftCalendarPeriod("day", "2028-02-29", 1)).toBe("2028-03-01");
  expect(shiftCalendarPeriod("day", "2028-03-01", -1)).toBe("2028-02-29");
  expect(shiftCalendarPeriod("list", "2028-02-29", 1)).toBe("2028-03-07");
  expect(shiftCalendarPeriod("week", "2028-03-05", -1)).toBe("2028-02-27");
});

it("uses only known views from a URL or saved calendar choice", () => {
  expect(parseCalendarView("month")).toBe("month");
  expect(parseCalendarView("week_grid")).toBeUndefined();
  expect(parseCalendarView(null)).toBeUndefined();
});

it("fetches only the visible civil dates for day, week and list", () => {
  const selected = "2028-03-05";
  const week = [
    "2028-02-28",
    "2028-02-29",
    "2028-03-01",
    "2028-03-02",
    "2028-03-03",
    "2028-03-04",
    "2028-03-05",
  ];

  const day = calendarDates("day", selected);
  expect(day).toEqual([selected]);
  expect(calendarWindow("day", selected, day)).toEqual({ from: selected, to: selected });

  for (const view of ["week", "list"] as const) {
    const visible = calendarDates(view, selected);
    expect(visible).toEqual(week);
    expect(calendarWindow(view, selected, visible)).toEqual({
      from: "2028-02-28",
      to: selected,
    });
  }
});

it("preserves the selected day when a month shift crosses a year", () => {
  expect(shiftCalendarPeriod("month", "2027-12-15", 1)).toBe("2028-01-15");
  expect(shiftCalendarPeriod("month", "2028-01-15", -1)).toBe("2027-12-15");
});

function calendarAccount(
  id: string,
  backfillDays: number,
  status: CalendarAccount["status"] = "active",
): CalendarAccount {
  return {
    id,
    label: id,
    access_mode: "read_only",
    status,
    settings: {
      agent_read: "off",
      backfill_days: backfillDays,
      export_default: "none",
      export_horizon_days: 90,
      export_title_mode: "generic",
      import_declined: false,
    },
    last_success_at: null,
  };
}

function googleCalendar(
  id: string,
  account_id: string,
  fields: Partial<GoogleCalendar> = {},
): GoogleCalendar {
  return {
    id,
    account_id,
    summary: id,
    color_index: 0,
    access_role: "reader",
    is_primary: false,
    is_reference: false,
    read_enabled: true,
    is_destination: false,
    team_id: "team",
    share_mode: "private",
    remind_for_imported: false,
    visible_in_view: true,
    state: "active",
    ...fields,
  };
}

describe("Google range calendars", () => {
  const today = "2028-03-01";

  it.each<[number, string, string]>([
    [0, "2028-03-01", "2028-02-29"],
    [30, "2028-01-31", "2028-01-30"],
    [90, "2027-12-02", "2027-12-01"],
    [365, "2027-03-02", "2027-03-01"],
    [45, "2028-01-31", "2028-01-30"],
  ])("excludes dates inside the saved history window (%s days)", (days, boundary, earlier) => {
    const roster = {
      accounts: [calendarAccount("account", days)],
      calendars: [googleCalendar("work", "account")],
    };

    expect(googleRangeCalendars(today, { from: boundary, to: boundary }, roster)).toEqual([]);
    expect(googleRangeCalendars(today, { from: earlier, to: earlier }, roster)).toEqual([
      `work:active:${days}`,
    ]);
  });

  it("requests only eligible calendars beyond the 90-day future window in stable order", () => {
    const roster = {
      accounts: [
        calendarAccount("account", 365),
        calendarAccount("delayed", 30, "delayed"),
        calendarAccount("paused", 30, "paused"),
        calendarAccount("suspended", 30, "suspended"),
      ],
      calendars: [
        googleCalendar("z-calendar", "account"),
        googleCalendar("a-calendar", "delayed"),
        googleCalendar("paused-calendar", "paused"),
        googleCalendar("suspended-calendar", "suspended"),
        googleCalendar("unknown-calendar", "unknown"),
        googleCalendar("removed-calendar", "account", { state: "removed" }),
        googleCalendar("unavailable-calendar", "account", { state: "unavailable" }),
        googleCalendar("read-disabled-calendar", "account", { read_enabled: false }),
        googleCalendar("hidden-calendar", "account", { visible_in_view: false }),
      ],
    };

    expect(googleRangeCalendars(today, { from: "2028-05-26", to: "2028-05-30" }, roster)).toEqual(
      [],
    );
    expect(googleRangeCalendars(today, { from: "2028-05-26", to: "2028-05-31" }, roster)).toEqual([
      "a-calendar:delayed:30",
      "z-calendar:active:365",
    ]);
  });
});
