import { localDayStartUtc } from "@/lib/mcp/local-day";
import { planWeekday, shiftPlanDate } from "./week-plan-model";

export const reportPresets = [
  "this_week",
  "last_week",
  "this_month",
  "last_month",
  "last_7",
  "last_30",
  "custom",
] as const;
export type ReportPreset = (typeof reportPresets)[number];
export type ReportPeriod = { from: string; to: string };
export const reportGroups = ["project", "direction", "task", "team", "member"] as const;
export type ReportGroup = (typeof reportGroups)[number];
export const reportSources = ["timer", "manual", "from_plan"] as const;
export type ReportSource = (typeof reportSources)[number];
export type SourceSeconds = Record<ReportSource, number>;
const dayMillis = 86_400_000;

function monthStart(date: string, offset = 0) {
  const month = new Date(`${date.slice(0, 7)}-01T00:00:00Z`);
  month.setUTCMonth(month.getUTCMonth() + offset);
  return month.toISOString().slice(0, 10);
}

export function reportPeriod(preset: Exclude<ReportPreset, "custom">, today: string): ReportPeriod {
  if (preset === "this_month" || preset === "last_month") {
    const offset = preset === "last_month" ? -1 : 0;
    return {
      from: monthStart(today, offset),
      to: shiftPlanDate(monthStart(today, offset + 1), -1),
    };
  }
  if (preset === "last_7" || preset === "last_30")
    return { from: shiftPlanDate(today, preset === "last_7" ? -6 : -29), to: today };
  const monday = shiftPlanDate(today, 1 - planWeekday(today) - (preset === "last_week" ? 7 : 0));
  return { from: monday, to: shiftPlanDate(monday, 6) };
}

function validDate(date: string | null): date is string {
  if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
  const instant = Date.parse(`${date}T00:00:00Z`);
  return Number.isFinite(instant) && new Date(instant).toISOString().slice(0, 10) === date;
}

export function validReportPeriod(period: ReportPeriod) {
  return (
    validDate(period.from) &&
    validDate(period.to) &&
    period.from <= period.to &&
    Date.parse(period.to) - Date.parse(period.from) < 3660 * dayMillis
  );
}

export function readReportPeriod(search: string): ReportPeriod | undefined {
  const params = new URLSearchParams(search);
  const period = { from: params.get("from") ?? "", to: params.get("to") ?? "" };
  return validReportPeriod(period) ? period : undefined;
}

export function reportBounds(period: ReportPeriod, timeZone: string) {
  return {
    from: localDayStartUtc(period.from, timeZone),
    to: localDayStartUtc(shiftPlanDate(period.to, 1), timeZone),
  };
}

export function reportBuckets(period: ReportPeriod, totals: { day: string; seconds: number }[]) {
  if (!validReportPeriod(period)) return [];
  const days = (Date.parse(period.to) - Date.parse(period.from)) / dayMillis + 1;
  const byDay = new Map(totals.map(({ day, seconds }) => [day, seconds]));
  const buckets: (ReportPeriod & { seconds: number })[] = [];
  for (let from = period.from; from <= period.to; ) {
    const next =
      days > 180 ? monthStart(from, 1) : shiftPlanDate(from, days > 31 ? 8 - planWeekday(from) : 1);
    const end = shiftPlanDate(next, -1);
    const to = end < period.to ? end : period.to;
    let seconds = 0;
    for (let day = from; day <= to; day = shiftPlanDate(day, 1)) seconds += byDay.get(day) ?? 0;
    buckets.push({ from, to, seconds });
    from = next;
  }
  return buckets;
}

export type ReportOptions = {
  scope: "me" | "team" | "workspace";
  group: ReportGroup;
  sort: "desc" | "asc" | "name";
  team: string;
  member: string;
  direction: string;
  excluded: string[];
  noProject: boolean;
  source: ReportSource | "";
  unplanned: boolean;
  review: boolean;
};

export function readReportOptions(params: URLSearchParams): ReportOptions {
  const group = reportGroups.find((item) => item === params.get("group")) ?? "project";
  const source = reportSources.find((item) => item === params.get("source")) ?? "";
  const scope = params.get("scope");
  const sort = params.get("sort");
  return {
    scope: scope === "team" || scope === "workspace" ? scope : "me",
    group,
    source,
    sort: sort === "asc" || sort === "name" ? sort : "desc",
    team: params.get("team") ?? "",
    member: params.get("member") ?? "",
    direction: params.get("direction") ?? "",
    excluded: params.getAll("exclude"),
    noProject: params.get("without_empty") !== "1",
    unplanned: params.get("unplanned") === "1",
    review: params.get("review") === "1",
  };
}

export function reportSearch(period: ReportPeriod, options: ReportOptions) {
  const query = new URLSearchParams({
    section: "reports",
    ...period,
    group: options.group,
    sort: options.sort,
    scope: options.scope,
  });
  for (const key of ["team", "member", "direction", "source"] as const)
    if (options[key]) query.set(key, options[key]);
  for (const id of options.excluded) query.append("exclude", id);
  if (!options.noProject) query.set("without_empty", "1");
  if (options.unplanned) query.set("unplanned", "1");
  if (options.review) query.set("review", "1");
  return query.toString();
}
