import { shiftPlanDate, weekDates } from "./week-plan-model";

export const calendarViews = ["week", "day", "month", "list"] as const;
export type CalendarView = (typeof calendarViews)[number];

export function parseCalendarView(value: string | null | undefined) {
  return calendarViews.find((view) => view === value);
}

function monthStart(date: string, offset = 0) {
  const start = new Date(`${date.slice(0, 7)}-01T00:00:00Z`);
  start.setUTCMonth(start.getUTCMonth() + offset);
  return start.toISOString().slice(0, 10);
}

export function calendarDates(view: CalendarView, selected: string) {
  if (view === "day") return [selected];
  if (view !== "month") return weekDates(selected);
  const [first] = weekDates(monthStart(selected));
  return Array.from({ length: 42 }, (_, day) => shiftPlanDate(first, day));
}

export function calendarWindow(view: CalendarView, selected: string, visible: string[]) {
  if (view === "month")
    return { from: monthStart(selected), to: shiftPlanDate(monthStart(selected, 1), -1) };
  return { from: visible[0], to: visible[visible.length - 1] };
}

export function shiftCalendarPeriod(view: CalendarView, date: string, delta: -1 | 1) {
  if (view !== "month") return shiftPlanDate(date, (view === "day" ? 1 : 7) * delta);
  const first = monthStart(date, delta);
  const last = shiftPlanDate(monthStart(first, 1), -1);
  return shiftPlanDate(first, Math.min(Number(date.slice(8)), Number(last.slice(8))) - 1);
}
