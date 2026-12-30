import { mondayFor } from "./catalog-dialog";
import { localDay } from "./task-views";

export function goalWeekStart(timeZone: string, now = new Date()) {
  return mondayFor(localDay(now, timeZone));
}

export function goalWeekRange(week: string, locale: string, includeYear = true) {
  const start = new Date(`${week}T00:00:00Z`);
  const end = new Date(start);
  end.setUTCDate(end.getUTCDate() + 6);
  const date = new Intl.DateTimeFormat(locale, {
    month: "short",
    day: "numeric",
    year: includeYear ? "numeric" : undefined,
    timeZone: "UTC",
  });
  return includeYear ? date.formatRange(start, end) : `${date.format(start)} – ${date.format(end)}`;
}

export function goalReviewWeek(timeZone: string, now = new Date()) {
  const day = localDay(now, timeZone);
  const weekday = new Date(`${day}T00:00:00Z`).getUTCDay();
  const hour = Number(
    new Intl.DateTimeFormat("en-GB", { timeZone, hour: "numeric", hourCycle: "h23" }).format(now),
  );
  if (weekday === 0 && hour >= 18) return mondayFor(day);
  if (weekday === 1 && hour < 12) return mondayFor(day, -7);
}

export function achievedInGoalWeek(completedAt: string | null, week: string, timeZone: string) {
  return Boolean(completedAt && localDay(new Date(completedAt), timeZone) < mondayFor(week, 7));
}
