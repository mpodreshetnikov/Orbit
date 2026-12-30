import { expect, it } from "vitest";
import type { TrackingEntry } from "@/hooks/use-time-tracking-entries";
import {
  trackingDateScope,
  trackingDaySlices,
  trackingDayTotals,
  trackingRetimedRange,
  trackingScalePositions,
} from "./tracking-today-model";

function entry(id: string, from: string, to: string | null, fields: Partial<TrackingEntry> = {}) {
  return {
    id,
    start_at: from,
    end_at: to,
    tz: "UTC",
    source: "timer",
    is_time_approximate: false,
    ...fields,
  } as TrackingEntry;
}

it("bounds a DST-short day in each record's own zone and omits slices touching the boundary", () => {
  const day = "2026-03-08";
  const zone = { tz: "America/New_York" };
  const morning = entry("morning", "2026-03-08T04:50:00Z", "2026-03-08T05:30:00Z", zone);
  const overnight = entry("overnight", "2026-03-09T03:30:00Z", null, zone);
  const touching = entry("touching", "2026-03-08T04:00:00Z", "2026-03-08T05:00:00Z", zone);
  const slices = trackingDaySlices(
    [morning, overnight, touching],
    day,
    Date.parse("2026-03-09T04:30:00Z"),
  );
  expect(trackingDateScope(day)).toEqual({
    from: "2026-03-07T00:00:00Z",
    to: "2026-03-10T00:00:00Z",
  });
  expect(slices).toEqual([
    {
      record: morning,
      from: Date.parse("2026-03-08T05:00:00Z"),
      to: Date.parse("2026-03-08T05:30:00Z"),
      startClipped: true,
      endClipped: false,
    },
    {
      record: overnight,
      from: Date.parse("2026-03-09T03:30:00Z"),
      to: Date.parse("2026-03-09T04:00:00Z"),
      startClipped: false,
      endClipped: true,
    },
  ]);
  expect(trackingScalePositions(slices, day).map(({ start, end }) => [start, end])).toEqual([
    [0, 30],
    [1410, 1440],
  ]);
});

it("preserves source totals separately from the achieved union", () => {
  const day = "2026-03-08";
  const now = Date.parse(`${day}T10:15:00Z`);
  const slices = trackingDaySlices(
    [
      entry("timer", `${day}T09:00:00Z`, `${day}T10:00:00Z`),
      entry("manual", `${day}T09:30:00Z`, null, { source: "manual" }),
    ],
    day,
    now,
  );
  expect(trackingDayTotals(slices, now)).toEqual({
    actual: 4500,
    sources: [
      { source: "timer", seconds: 3600 },
      { source: "manual", seconds: 2700 },
      { source: "from_plan", seconds: 0 },
    ],
  });
});

it("packs same-start overlaps, reuses a lane at the end boundary, and omits approximate entries", () => {
  const day = "2026-03-08";
  const at = (clock: string) => `${day}T${clock}Z`;
  const slices = trackingDaySlices(
    [
      entry("short", at("09:00:00"), at("09:20:00")),
      entry("after", at("10:00:00"), at("10:00:12")),
      entry("reuse", at("09:20:00"), at("09:45:00")),
      entry("long", at("09:00:00"), at("10:00:00")),
      entry("untimed", at("08:00:00"), at("09:45:00"), { is_time_approximate: true }),
    ],
    day,
    Date.parse(at("11:00:00")),
  );
  expect(
    trackingScalePositions(slices, day).map(({ record, start, end, lane, lanes }) => ({
      id: record.id,
      start,
      end,
      lane,
      lanes,
    })),
  ).toEqual([
    { id: "long", start: 540, end: 600, lane: 0, lanes: 2 },
    { id: "short", start: 540, end: 560, lane: 1, lanes: 2 },
    { id: "reuse", start: 560, end: 585, lane: 1, lanes: 2 },
    { id: "after", start: 600, end: 601, lane: 0, lanes: 1 },
  ]);
});

it("resizes one endpoint and enforces the exact minimum, day maximum, and server-now boundaries", () => {
  const record = entry("timed", "2026-03-08T09:00:00Z", "2026-03-08T10:00:00Z");
  const now = Date.parse("2026-03-08T10:01:00Z");
  expect(trackingRetimedRange(record, "start", 59, now)).toEqual({
    start_at: "2026-03-08T09:59:00.000Z",
    end_at: "2026-03-08T10:00:00.000Z",
  });
  expect(trackingRetimedRange(record, "start", 60, now)).toBeNull();
  expect(trackingRetimedRange(record, "start", -1380, now)).toEqual({
    start_at: "2026-03-07T10:00:00.000Z",
    end_at: "2026-03-08T10:00:00.000Z",
  });
  expect(trackingRetimedRange(record, "start", -1381, now)).toBeNull();
  expect(trackingRetimedRange(record, "end", 1, now)).toEqual({
    start_at: "2026-03-08T09:00:00.000Z",
    end_at: "2026-03-08T10:01:00.000Z",
  });
  expect(trackingRetimedRange(record, "end", 2, now)).toBeNull();
  expect(trackingRetimedRange(record, "end", 0, now)).toBeNull();
  expect(trackingRetimedRange({ ...record, end_at: null }, "start", 1, now)).toBeNull();
});
