import { localDayStartUtc } from "@/lib/mcp/local-day";
import type { TrackingEntry } from "@/hooks/use-time-tracking-entries";
import { trackingClock, trackingUnionSeconds } from "./tracking-model";
import { planMinute, shiftPlanDate } from "./week-plan-model";

export function trackingDateScope(date: string) {
  return {
    from: `${shiftPlanDate(date, -1)}T00:00:00Z`,
    to: `${shiftPlanDate(date, 2)}T00:00:00Z`,
  };
}

export type TrackingDaySlice = {
  record: TrackingEntry;
  from: number;
  to: number;
  startClipped: boolean;
  endClipped: boolean;
};

export function trackingDaySlices(entries: TrackingEntry[], date: string, now: number) {
  const ranges = new Map<string, { from: number; to: number }>();
  return entries.flatMap<TrackingDaySlice>((record) => {
    const day = ranges.get(record.tz) ?? {
      from: Date.parse(localDayStartUtc(date, record.tz)),
      to: Date.parse(localDayStartUtc(shiftPlanDate(date, 1), record.tz)),
    };
    ranges.set(record.tz, day);
    const start = Date.parse(record.start_at);
    const end = record.end_at ? Date.parse(record.end_at) : now;
    const from = Math.max(start, day.from);
    const to = Math.min(end, day.to);
    return to > from
      ? [{ record, from, to, startClipped: from > start, endClipped: to < end }]
      : [];
  });
}

const sources = ["timer", "manual", "from_plan"] as const;

export function trackingDayTotals(slices: TrackingDaySlice[], now: number) {
  const ranges = slices.map(({ record, from, to }) => ({
    source: record.source,
    start_at: new Date(from).toISOString(),
    end_at: new Date(to).toISOString(),
  }));
  return {
    actual: trackingUnionSeconds(ranges, now),
    sources: sources.map((source) => ({
      source,
      seconds: trackingUnionSeconds(
        ranges.filter((range) => range.source === source),
        now,
      ),
    })),
  };
}

type ScaleSlice = TrackingDaySlice & { start: number; end: number; lane: number; lanes: number };

export function trackingScalePositions(slices: TrackingDaySlice[], date: string) {
  const next = shiftPlanDate(date, 1);
  const items = slices
    .filter(({ record }) => !record.is_time_approximate)
    .map<ScaleSlice>((slice) => {
      const { record, from, to, startClipped } = slice;
      const start = startClipped ? 0 : planMinute(trackingClock(new Date(from), record.tz));
      const midnight = Date.parse(localDayStartUtc(next, record.tz));
      const endClock = to === midnight ? 1440 : planMinute(trackingClock(new Date(to), record.tz));
      // A repeated local hour can end at exactly the same clock reading.
      const end = endClock <= start ? Math.min(1440, start + (to - from) / 60_000) : endClock;
      return { ...slice, start, end: Math.max(start + 1, end), lane: 0, lanes: 1 };
    })
    .sort((a, b) => a.start - b.start || b.end - a.end);

  let group: ScaleSlice[] = [];
  // Stryker disable next-line ArrayDeclaration: the first group clears edges before use, and an empty day never reads them.
  const edges: number[] = [];
  let right = -Infinity;
  for (const item of items) {
    if (item.start >= right) {
      for (const previous of group) previous.lanes = edges.length;
      group = [];
      edges.length = 0;
    }
    const free = edges.findIndex((end) => end <= item.start);
    item.lane = free < 0 ? edges.length : free;
    edges[item.lane] = item.end;
    right = Math.max(right, item.end);
    group.push(item);
  }
  for (const item of group) item.lanes = edges.length;
  return items;
}

export function trackingRetimedRange(
  entry: TrackingEntry,
  edge: "start" | "end",
  minutes: number,
  now: number,
) {
  if (!entry.end_at || !minutes) return null;
  const delta = minutes * 60_000;
  const from = Date.parse(entry.start_at) + (edge === "start" ? delta : 0);
  const to = Date.parse(entry.end_at) + (edge === "end" ? delta : 0);
  return to - from < 60_000 || to - from > 86_400_000 || to > now
    ? null
    : { start_at: new Date(from).toISOString(), end_at: new Date(to).toISOString() };
}
