import { localDateTimeUtc } from "@/lib/mcp/local-day";
import { localDay } from "./task-views";

export type TrackingRange = { start_at: string; end_at: string | null };

export function trackingClock(now: Date, zone: string) {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: zone,
    hourCycle: "h23",
    hour: "2-digit",
    minute: "2-digit",
  }).format(now);
}

export function trackingLocalInput(instant: string | number, zone: string) {
  const date = new Date(instant);
  return `${localDay(date, zone)}T${trackingClock(date, zone)}`;
}

export function trackingInstant(wallClock: string, zone: string) {
  return localDateTimeUtc(wallClock, zone);
}

export function trackingElapsed(seconds: number) {
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  return `${hours}:${String(minutes).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`;
}

export function trackingHoursMinutes(seconds: number) {
  return trackingElapsed(seconds).slice(0, -3);
}

export function trackingUnionSeconds(
  intervals: TrackingRange[],
  now: number,
  from = 0,
  to = Infinity,
) {
  const ranges = intervals
    .map((interval) => ({
      from: Math.max(Date.parse(interval.start_at), from),
      to: Math.min(interval.end_at ? Date.parse(interval.end_at) : now, to),
    }))
    .filter((range) => Number.isFinite(range.from) && Number.isFinite(range.to))
    .sort((a, b) => a.from - b.from);
  let edge = -Infinity;
  let milliseconds = 0;
  for (const range of ranges) {
    milliseconds += Math.max(0, range.to - Math.max(edge, range.from));
    edge = Math.max(edge, range.to);
  }
  return Math.floor(milliseconds / 1000);
}
