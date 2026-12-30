import { shiftPlanDate } from "./week-plan-model";
import { trackingInstant, type TrackingRange } from "./tracking-model";

export function trackingDurationMinutes(value: string) {
  const input = value.trim().toLowerCase();
  const hoursMinutes = /^(\d+):([0-5]\d)$/.exec(input);
  const units = /^(?:(\d+)\s*[hч])?\s*(?:(\d+)\s*(?:min|m|мин\.?|м))?$/.exec(input);
  const minutes = /^\d+$/.test(input)
    ? Number(input)
    : hoursMinutes
      ? Number(hoursMinutes[1]) * 60 + Number(hoursMinutes[2])
      : units
        ? Number(units[1] ?? 0) * 60 + Number(units[2] ?? 0)
        : 0;
  return minutes >= 1 && minutes <= 1440 ? minutes : null;
}

function clock(value: string) {
  const trimmed = value.trim();
  const normalized = /^\d{3,4}$/.test(trimmed)
    ? trimmed.padStart(4, "0").replace(/^(\d{2})(\d{2})$/, "$1:$2")
    : /^\d{1,2}:\d{2}$/.test(trimmed)
      ? trimmed.padStart(5, "0")
      : trimmed;
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(normalized) ? normalized : null;
}

export type EntryRange = { start_at: string; end_at: string };

export function trackingEntryRange({
  date,
  start,
  end,
  duration,
  mode,
  zone,
  now,
}: {
  date: string;
  start: string;
  end: string;
  duration: string;
  mode: "duration" | "end";
  zone: string;
  now: number;
}): EntryRange | null {
  const startClock = clock(start);
  const startAt = startClock && trackingInstant(`${date}T${startClock}`, zone);
  if (!startAt) return null;
  const startAtMs = Date.parse(startAt);

  let finish: number;
  if (mode === "duration") {
    const minutes = trackingDurationMinutes(duration);
    if (!minutes) return null;
    finish = startAtMs + minutes * 60_000;
  } else {
    const endClock = clock(end);
    if (!endClock) return null;
    const endDate = endClock < startClock ? shiftPlanDate(date, 1) : date;
    const endAt = trackingInstant(`${endDate}T${endClock}`, zone);
    if (!endAt) return null;
    finish = Date.parse(endAt);
  }
  if (finish - startAtMs < 60_000 || finish - startAtMs > 86_400_000 || finish > now) return null;
  return { start_at: startAt, end_at: new Date(finish).toISOString() };
}

export function trackingAlternatives(range: EntryRange, existing: TrackingRange[], now: number) {
  const start = Date.parse(range.start_at);
  const end = Date.parse(range.end_at);
  const duration = end - start;
  const first = start - 86_400_000;
  const last = Math.min(now, end + 86_400_000);
  const busy = existing
    .map((entry) => ({
      start: Math.max(first, Date.parse(entry.start_at)),
      end: Math.min(last, entry.end_at ? Date.parse(entry.end_at) : now),
    }))
    .filter((entry) => entry.end > entry.start)
    .sort((a, b) => a.start - b.start);
  const free = [];
  let previous = first;
  for (const entry of busy) {
    if (entry.start > previous) free.push({ start: previous, end: entry.start });
    previous = Math.max(previous, entry.end);
  }
  if (previous < last) free.push({ start: previous, end: last });

  const shifts = free
    .filter((gap) => gap.end - gap.start >= duration)
    .map((gap) => Math.min(Math.max(start, gap.start), gap.end - duration))
    .sort((a, b) => Math.abs(a - start) - Math.abs(b - start) || a - b);
  const [trim] = free
    .map((gap) => ({ start: Math.max(start, gap.start), end: Math.min(end, gap.end) }))
    .filter((gap) => gap.end - gap.start >= 60_000)
    .sort((a, b) => b.end - b.start - (a.end - a.start) || a.start - b.start);
  const [shift] = shifts;
  const asRange = (from: number, to: number) => ({
    start_at: new Date(from).toISOString(),
    end_at: new Date(to).toISOString(),
  });
  return {
    shift: shift === undefined ? undefined : asRange(shift, shift + duration),
    trim: trim ? asRange(trim.start, trim.end) : undefined,
  };
}
