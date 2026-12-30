import { expect, it } from "vitest";
import {
  calendarDates,
  calendarWindow,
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
  expect(shiftCalendarPeriod("list", "2028-02-29", 1)).toBe("2028-03-07");
});

it("uses only known views from a URL or saved calendar choice", () => {
  expect(parseCalendarView("month")).toBe("month");
  expect(parseCalendarView("week_grid")).toBeUndefined();
  expect(parseCalendarView(null)).toBeUndefined();
});
