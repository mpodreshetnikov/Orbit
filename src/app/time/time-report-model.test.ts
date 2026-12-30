import { expect, it } from "vitest";
import { reportBuckets, reportBounds, reportPeriod, readReportPeriod } from "./time-report-model";

it("uses leap-month bounds and an exclusive next local midnight across a DST transition", () => {
  expect(reportPeriod("last_month", "2028-03-29")).toEqual({
    from: "2028-02-01",
    to: "2028-02-29",
  });
  expect(reportBounds({ from: "2026-03-29", to: "2026-03-29" }, "Europe/Berlin")).toEqual({
    from: "2026-03-28T23:00:00.000Z",
    to: "2026-03-29T22:00:00.000Z",
  });
});

it("keeps empty days and bounds drilldown buckets to the selected period", () => {
  const period = { from: "2028-02-29", to: "2028-04-04" };
  const buckets = reportBuckets(period, [
    { day: "2028-02-29", seconds: 900 },
    { day: "2028-03-07", seconds: 1800 },
  ]);
  expect(buckets[0]).toEqual({ from: "2028-02-29", to: "2028-03-05", seconds: 900 });
  expect(buckets[1]).toEqual({ from: "2028-03-06", to: "2028-03-12", seconds: 1800 });
  expect(buckets[2]).toEqual({ from: "2028-03-13", to: "2028-03-19", seconds: 0 });
  expect(buckets.at(-1)).toEqual({ from: "2028-04-03", to: "2028-04-04", seconds: 0 });
});

it("ignores a reversed or nonexistent shared period", () => {
  expect(readReportPeriod("?from=2028-03-09&to=2028-03-01")).toBeUndefined();
  expect(readReportPeriod("?from=2026-02-29&to=2026-03-01")).toBeUndefined();
});
