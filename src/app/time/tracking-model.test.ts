import { expect, it } from "vitest";
import {
  trackingElapsed,
  trackingHoursMinutes,
  trackingInstant,
  trackingLocalInput,
  trackingUnionSeconds,
} from "./tracking-model";

it("unions unsorted and nested time ranges after clipping them to both window bounds", () => {
  const ranges = [
    { start_at: "unavailable", end_at: null },
    { start_at: "2026-03-08T09:00:00Z", end_at: "invalid" },
    { start_at: "2026-03-08T10:30:00Z", end_at: null },
    { start_at: "2026-03-08T09:10:00Z", end_at: "2026-03-08T09:20:00Z" },
    { start_at: "2026-03-08T08:00:00Z", end_at: "2026-03-08T10:00:00Z" },
    { start_at: "2026-03-08T09:45:00Z", end_at: "2026-03-08T10:10:00Z" },
    { start_at: "2026-03-08T10:25:00Z", end_at: "2026-03-08T10:20:00Z" },
    { start_at: "2026-03-08T10:25:00Z", end_at: "2026-03-08T10:25:00Z" },
  ];
  expect(
    trackingUnionSeconds(
      ranges,
      Date.parse("2026-03-08T11:00:00Z"),
      Date.parse("2026-03-08T09:00:00Z"),
      Date.parse("2026-03-08T10:45:00Z"),
    ),
  ).toBe(5100);
  expect(trackingUnionSeconds(ranges, Date.parse("2026-03-08T10:30:00Z"))).toBe(7800);
});

it("floors fractional seconds once after combining independent intervals", () => {
  expect(
    trackingUnionSeconds(
      [
        { start_at: "2026-03-08T09:00:00.200Z", end_at: "2026-03-08T09:00:00.900Z" },
        { start_at: "2026-03-08T09:00:01.100Z", end_at: "2026-03-08T09:00:01.900Z" },
      ],
      Date.parse("2026-03-08T09:01:00Z"),
    ),
  ).toBe(1);
});

it("renders local midnight as 00:00 and preserves elapsed seconds when requested", () => {
  expect(trackingLocalInput("2026-03-08T15:00:00Z", "Asia/Tokyo")).toBe("2026-03-09T00:00");
  expect(trackingInstant("2026-03-09T00:00", "Asia/Tokyo")).toBe("2026-03-08T15:00:00.000Z");
  expect(trackingElapsed(90_064)).toBe("25:01:04");
  expect(trackingHoursMinutes(90_064)).toBe("25:01");
});
