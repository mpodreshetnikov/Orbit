import { mondayFor } from "./catalog-dialog";
import { localDay } from "./task-views";

export function goalWeekStart(timeZone: string, now = new Date()) {
  return mondayFor(localDay(now, timeZone));
}

export function goalWeekRange(week: string, locale: string, includeYear = true) {
  const start = new Date(`${week}T00:00:00Z`);
  const end = new Date(start);
  end.setUTCDate(end.getUTCDate() + 6);
  return new Intl.DateTimeFormat(locale, {
    month: "short",
    day: "numeric",
    year: includeYear ? "numeric" : undefined,
    timeZone: "UTC",
  }).formatRange(start, end);
}
