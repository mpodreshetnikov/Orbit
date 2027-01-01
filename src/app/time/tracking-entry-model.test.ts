import { describe, expect, it } from "vitest";
import {
  trackingAlternatives,
  trackingDurationMinutes,
  trackingEntryRange,
} from "./tracking-entry-model";

const date = "2026-01-02";
const iso = (clock: string, day = date) => `${day}T${clock}:00.000Z`;
const interval = (from: string, to: string) => ({ start_at: iso(from), end_at: iso(to) });

describe("trackingDurationMinutes", () => {
  it.each([
    ["1", 1],
    ["  045  ", 45],
    ["1440", 1440],
    ["0:01", 1],
    ["1:05", 65],
    ["24:00", 1440],
    ["02H 05MIN", 125],
    ["2h", 120],
    ["5 m", 5],
    ["1h10m", 70],
    ["1ч 30мин.", 90],
    ["2 Ч", 120],
    ["05м", 5],
  ])("converts %s to %d elapsed minutes", (input, elapsed) => {
    expect(trackingDurationMinutes(input)).toBe(elapsed);
  });

  it.each([
    "",
    "0",
    "0:00",
    "0h",
    "1441",
    "24:01",
    "25h",
    "1441m",
    "-1",
    "0.5h",
    "1e2",
    "1:1",
    "1:-1",
    "1:60",
    "1:990",
    "1:00x",
    "x1:00",
    ":05",
    "1.5",
    "1hh",
    "x1h",
    "1hr",
    "1minx",
    "1%",
    "1 m 5 h",
    "1h -3m",
    "2ч5мин..",
    "мин",
  ])("rejects malformed or out-of-range duration %j", (input) => {
    expect(trackingDurationMinutes(input)).toBeNull();
  });
});

describe("trackingEntryRange", () => {
  const request = {
    date,
    start: "09:00",
    end: "10:00",
    duration: "",
    mode: "end" as const,
    zone: "UTC",
    now: Date.parse(iso("23:59", "2026-01-03")),
  };

  it.each([
    [" 900 ", " 1000 ", "09:00", "10:00"],
    ["9:08", "10:01", "09:08", "10:01"],
    ["0:00", "0:01", "00:00", "00:01"],
    ["23:58", "2359", "23:58", "23:59"],
  ])("normalizes the entry clock range %s through %s", (start, end, from, to) => {
    expect(trackingEntryRange({ ...request, start, end })).toEqual(interval(from, to));
  });

  it.each([
    "9:0",
    "9::00",
    "900:00",
    "009:00",
    "1:600",
    "0:000",
    "09:00:00",
    "1:1",
    "24:00",
    "29:00",
    "09:60",
    "999",
    "99",
    "90000",
    "x09:00",
    "09:00x",
    "x0900",
    "0900x",
    "090:00",
    "09:000",
    "9.00",
    "9:5",
    "",
  ])("rejects malformed clock input %j in either field", (clock) => {
    expect(trackingEntryRange({ ...request, start: clock })).toBeNull();
    expect(trackingEntryRange({ ...request, end: clock })).toBeNull();
  });

  it("uses the chosen mode and crosses midnight only when the end clock is earlier", () => {
    expect(trackingEntryRange({ ...request, start: "23:58", end: "00:01" })).toEqual({
      start_at: iso("23:58"),
      end_at: iso("00:01", "2026-01-03"),
    });
    expect(trackingEntryRange({ ...request, end: "09:00" })).toBeNull();
    expect(
      trackingEntryRange({ ...request, duration: "2h", end: "invalid", mode: "duration" }),
    ).toEqual(interval("09:00", "11:00"));
    expect(trackingEntryRange({ ...request, duration: "invalid", mode: "duration" })).toBeNull();
  });

  it("enforces future and elapsed-time limits at exact boundaries", () => {
    expect(trackingEntryRange({ ...request, now: Date.parse(iso("10:00")) })).toEqual(
      interval("09:00", "10:00"),
    );
    expect(trackingEntryRange({ ...request, now: Date.parse(iso("10:00")) - 1 })).toBeNull();
    expect(trackingEntryRange({ ...request, mode: "duration", duration: "24h" })).toEqual({
      start_at: iso("09:00"),
      end_at: iso("09:00", "2026-01-03"),
    });
  });

  it("applies elapsed-time limits to DST clock changes without rolling impossible local times", () => {
    const spring = {
      ...request,
      date: "2026-03-08",
      zone: "America/New_York",
      now: Date.parse("2026-11-03T00:00:00Z"),
    };
    expect(trackingEntryRange({ ...spring, start: "02:10", end: "03:30" })).toBeNull();
    expect(trackingEntryRange({ ...spring, start: "01:40", end: "02:10" })).toBeNull();
    expect(trackingEntryRange({ ...spring, start: "01:59", end: "03:00" })).toEqual({
      start_at: "2026-03-08T06:59:00.000Z",
      end_at: "2026-03-08T07:00:00.000Z",
    });
    const autumn = { ...spring, date: "2026-11-01", start: "00:00" };
    expect(trackingEntryRange({ ...autumn, end: "23:00" })).toEqual({
      start_at: "2026-11-01T04:00:00.000Z",
      end_at: "2026-11-02T04:00:00.000Z",
    });
    expect(trackingEntryRange({ ...autumn, end: "23:01" })).toBeNull();
    expect(trackingEntryRange({ ...request, date: "2026-02-31" })).toBeNull();
  });
});

describe("trackingAlternatives", () => {
  const target = interval("09:00", "10:00");
  const after = Date.parse(iso("18:00"));

  it("leaves an available range unchanged and ignores empty or reversed records", () => {
    expect(
      trackingAlternatives(
        target,
        [
          interval("09:10", "09:10"),
          interval("09:40", "09:30"),
          interval("08:00", "09:00"),
          interval("10:00", "11:00"),
        ],
        after,
      ),
    ).toEqual({ shift: target, trim: target });
  });

  it("prefers the earliest equal-distance shift and earliest equal-size trim", () => {
    expect(trackingAlternatives(target, [interval("09:20", "09:40")], after)).toEqual({
      shift: interval("08:20", "09:20"),
      trim: interval("09:00", "09:20"),
    });
  });

  it("uses the nearer shift and the larger remaining part when they occur later", () => {
    expect(trackingAlternatives(target, [interval("09:05", "09:20")], after)).toEqual({
      shift: interval("09:20", "10:20"),
      trim: interval("09:20", "10:00"),
    });
  });

  it("merges nested and overlapping records without inventing time between them", () => {
    expect(
      trackingAlternatives(
        target,
        [interval("09:38", "10:10"), interval("09:15", "09:45"), interval("09:30", "09:35")],
        after,
      ),
    ).toEqual({
      shift: interval("08:15", "09:15"),
      trim: interval("09:00", "09:15"),
    });
  });

  it("rejects a future shift and keeps exactly one minute of available time", () => {
    const now = Date.parse(iso("10:00"));
    const start_at = iso("08:00", "2026-01-01");
    expect(trackingAlternatives(target, [{ start_at, end_at: iso("09:59") }], now)).toEqual({
      shift: undefined,
      trim: interval("09:59", "10:00"),
    });
    expect(
      trackingAlternatives(target, [{ start_at, end_at: "2026-01-02T09:59:01.000Z" }], now),
    ).toEqual({ shift: undefined, trim: undefined });
  });

  it("fits a shift exactly into the only free gap with the required elapsed duration", () => {
    expect(
      trackingAlternatives(
        target,
        [
          { start_at: iso("08:00", "2026-01-01"), end_at: iso("08:00") },
          { start_at: iso("09:00"), end_at: null },
        ],
        after,
      ),
    ).toEqual({ shift: interval("08:00", "09:00"), trim: undefined });
  });

  it("does not offer options outside the bounded search window or during an ongoing record", () => {
    expect(
      trackingAlternatives(
        target,
        [{ start_at: iso("09:00", "2026-01-01"), end_at: iso("10:00", "2026-01-03") }],
        Date.parse(iso("21:00", "2026-01-04")),
      ),
    ).toEqual({ shift: undefined, trim: undefined });
    expect(
      trackingAlternatives(target, [{ start_at: iso("09:00", "2026-01-01"), end_at: null }], after),
    ).toEqual({ shift: undefined, trim: undefined });
  });
});
