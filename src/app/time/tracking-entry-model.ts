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
  // Normalize HMM, HHMM, H:MM and HH:MM. trackingInstant validates the local time.
  const parts = /^(\d{1,2}):?(\d{2})$/.exec(value.trim());
  return parts ? `${parts[1].padStart(2, "0")}:${parts[2]}` : null;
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
    const minutes = trackingDurationMinutes(duration) ?? 0;
    finish = startAtMs + minutes * 60_000;
  } else {
    const endClock = clock(end);
    const endDate = endClock && endClock < startClock ? shiftPlanDate(date, 1) : date;
    const endAt = endClock && trackingInstant(`${endDate}T${endClock}`, zone);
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
  // Gaps are chronological, so stable sorting keeps the earlier choice on ties.
  // Both searches below discard gaps shorter than a minute, including overlaps.
  let previous = first;
  const free = busy.map((entry) => {
    const gap = { start: previous, end: entry.start };
    previous = Math.max(previous, entry.end);
    return gap;
  });
  free.push({ start: previous, end: last });

  const shifts = free
    .filter((gap) => gap.end - gap.start >= duration)
    .map((gap) => Math.min(Math.max(start, gap.start), gap.end - duration))
    .sort((a, b) => Math.abs(a - start) - Math.abs(b - start));
  const [trim] = free
    .map((gap) => ({ start: Math.max(start, gap.start), end: Math.min(end, gap.end) }))
    .filter((gap) => gap.end - gap.start >= 60_000)
    .sort((a, b) => b.end - b.start - (a.end - a.start));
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
