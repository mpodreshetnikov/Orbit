export function isCalendarDay(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const iso = `${value}T00:00:00.000Z`;
  const instant = Date.parse(iso);
  return value.length === 10 && Number.isFinite(instant) && new Date(instant).toISOString() === iso;
}
