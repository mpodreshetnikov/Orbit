import type { CalendarAccount, CalendarRange, GoogleCalendar } from "@/hooks/use-time-calendar";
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
  if (view !== "month") {
    const days = view === "day" ? 1 : 7;
    return shiftPlanDate(date, delta === -1 ? -days : days);
  }
  const first = monthStart(date, delta);
  const last = shiftPlanDate(monthStart(first, 1), -1);
  return shiftPlanDate(first, Math.min(Number(date.slice(8)), Number(last.slice(8))) - 1);
}

export function googleRangeCalendars(
  today: string,
  range: CalendarRange,
  roster: { accounts: CalendarAccount[]; calendars: GoogleCalendar[] },
) {
  const beyondFutureWindow = range.to > shiftPlanDate(today, 90);
  const accounts = new Map(
    roster.accounts
      .filter(({ status, settings }) => {
        const history = settings.backfill_days;
        const days = [0, 30, 90, 365].includes(history) ? history : 30;
        return (
          status !== "paused" &&
          status !== "suspended" &&
          (beyondFutureWindow || range.from < shiftPlanDate(today, -days))
        );
      })
      .map(({ id, status, settings }) => [id, `${status}:${settings.backfill_days}`]),
  );
  return roster.calendars
    .filter(
      (calendar) =>
        calendar.state === "active" &&
        calendar.read_enabled &&
        calendar.visible_in_view &&
        accounts.has(calendar.account_id),
    )
    .map(({ id, account_id }) => `${id}:${accounts.get(account_id)}`)
    .sort();
}
