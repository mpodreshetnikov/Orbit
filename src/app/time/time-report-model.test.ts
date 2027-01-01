import { expect, it } from "vitest";
import {
  reportBuckets,
  reportBounds,
  reportPeriod,
  readReportPeriod,
  readReportOptions,
  reportSearch,
  validReportPeriod,
} from "./time-report-model";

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

it.each([
  ["this_week", { from: "2026-01-26", to: "2026-02-01" }],
  ["last_week", { from: "2026-01-19", to: "2026-01-25" }],
  ["this_month", { from: "2026-02-01", to: "2026-02-28" }],
  ["last_7", { from: "2026-01-26", to: "2026-02-01" }],
  ["last_30", { from: "2026-01-03", to: "2026-02-01" }],
] as const)("keeps preset %s aligned to its local calendar window", (preset, expected) => {
  expect(reportPeriod(preset, "2026-02-01")).toEqual(expected);
});

it("accepts just under the report bound and rejects malformed, missing, or overlong ranges", () => {
  const offset = (days: number) => new Date(Date.UTC(2026, 0, 1 + days)).toISOString().slice(0, 10);
  expect(readReportPeriod("?from=%2B010000-01-01&to=%2B010000-01-01")).toBeUndefined();
  expect(readReportPeriod("?from=2028-02-30&to=2028-03-01")).toBeUndefined();
  expect(validReportPeriod({ from: "2026-01-01", to: offset(3659) })).toBe(true);
  expect(validReportPeriod({ from: "2026-01-01", to: offset(3660) })).toBe(false);
  expect(readReportPeriod("?from=2028-02-29&to=2028-02-29")).toEqual({
    from: "2028-02-29",
    to: "2028-02-29",
  });
  expect(readReportPeriod("?from=2028-02-29")).toBeUndefined();
  expect(readReportPeriod("?to=2028-02-29")).toBeUndefined();
  expect(readReportPeriod("?from=2028-2-29&to=2028-02-29")).toBeUndefined();
  expect(reportBuckets({ from: "2026-02-29", to: "2026-03-01" }, [])).toEqual([]);
});

it("switches from day to week buckets after thirty-one days and preserves sums within range", () => {
  const totals = [
    { day: "2025-12-31", seconds: 100 },
    { day: "2026-01-01", seconds: 60 },
    { day: "2026-01-04", seconds: 300 },
    { day: "2026-02-01", seconds: 900 },
  ];
  const daily = reportBuckets({ from: "2026-01-01", to: "2026-01-31" }, totals);
  expect(daily).toHaveLength(31);
  expect(daily[0]).toEqual({ from: "2026-01-01", to: "2026-01-01", seconds: 60 });
  expect(daily[3]).toEqual({ from: "2026-01-04", to: "2026-01-04", seconds: 300 });
  expect(daily.at(-1)).toEqual({ from: "2026-01-31", to: "2026-01-31", seconds: 0 });
  const weekly = reportBuckets({ from: "2026-01-01", to: "2026-02-01" }, totals);
  expect(weekly).toHaveLength(5);
  expect(weekly[0]).toEqual({ from: "2026-01-01", to: "2026-01-04", seconds: 360 });
  expect(weekly.at(-1)).toEqual({ from: "2026-01-26", to: "2026-02-01", seconds: 900 });
});

it("uses month buckets beyond 180 days without extending the first or last month", () => {
  const from = "2026-01-15";
  const totals = [
    { day: "2026-01-14", seconds: 60 },
    { day: "2026-01-15", seconds: 90 },
    { day: "2026-01-31", seconds: 120 },
    { day: "2026-07-14", seconds: 240 },
    { day: "2026-07-15", seconds: 300 },
  ];
  const weekly = reportBuckets({ from, to: "2026-07-13" }, totals);
  expect(weekly[0]).toEqual({ from, to: "2026-01-18", seconds: 90 });
  const monthly = reportBuckets({ from, to: "2026-07-14" }, totals);
  expect(monthly).toHaveLength(7);
  expect(monthly[0]).toEqual({ from, to: "2026-01-31", seconds: 210 });
  expect(monthly[1]).toEqual({ from: "2026-02-01", to: "2026-02-28", seconds: 0 });
  expect(monthly.at(-1)).toEqual({ from: "2026-07-01", to: "2026-07-14", seconds: 240 });
});

it("round-trips explicit report filters and ignores unknown option values", () => {
  const period = { from: "2028-02-29", to: "2028-03-01" };
  const shared = new URLSearchParams(
    "scope=team&team=home&member=person&group=direction&sort=name&direction=chores&exclude=first&exclude=second&source=from_plan&without_empty=1&unplanned=1&review=1",
  );
  const options = readReportOptions(shared);
  expect(options).toEqual({
    scope: "team",
    team: "home",
    member: "person",
    group: "direction",
    sort: "name",
    direction: "chores",
    excluded: ["first", "second"],
    source: "from_plan",
    noProject: false,
    unplanned: true,
    review: true,
  });
  const serialized = new URLSearchParams(reportSearch(period, options));
  expect(serialized.get("section")).toBe("reports");
  expect(readReportPeriod(serialized.toString())).toEqual(period);
  expect(readReportOptions(serialized)).toEqual(options);
  const defaults = readReportOptions(
    new URLSearchParams(
      "scope=unknown&sort=unknown&group=unknown&source=unknown&without_empty=true&unplanned=0&review=true",
    ),
  );
  expect(defaults).toEqual({
    scope: "me",
    team: "",
    member: "",
    group: "project",
    sort: "desc",
    direction: "",
    excluded: [],
    source: "",
    noProject: true,
    unplanned: false,
    review: false,
  });
  const defaultQuery = new URLSearchParams(reportSearch(period, defaults));
  expect([...defaultQuery.keys()]).toEqual(["section", "from", "to", "group", "sort", "scope"]);
  expect(readReportOptions(new URLSearchParams("scope=workspace&sort=asc")).sort).toBe("asc");
});
