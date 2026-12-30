import { planWeekday } from "./week-plan-model";

export const repeatPresets = [
  "daily",
  "weekdays",
  "weekly",
  "monthly",
  "yearly",
  "custom",
] as const;
export const repeatFrequencies = ["day", "week", "month", "year"] as const;
export type RepeatPreset = (typeof repeatPresets)[number];
export type RepeatFrequency = (typeof repeatFrequencies)[number];
export type RepeatEnd = "never" | "on" | "after";
export type RepeatMonth = "day_of_month" | "weekday_ordinal";

export type RepeatRuleDraft = {
  preset: RepeatPreset;
  frequency: RepeatFrequency;
  interval: number;
  weekdays: number[];
  monthlyPattern: RepeatMonth;
  monthOrdinal: number;
  monthWeekday: number;
  end: RepeatEnd;
  endDate: string;
  endCount: number;
};

const frequencies = {
  daily: "day",
  weekdays: "week",
  weekly: "week",
  monthly: "month",
  yearly: "year",
} as const;
export const isoWeekdays = [1, 2, 3, 4, 5, 6, 7];

export function repeatFrequency(rule: Pick<RepeatRuleDraft, "preset" | "frequency">) {
  return rule.preset === "custom" ? rule.frequency : frequencies[rule.preset];
}

export function repeatRuleFields(rule: RepeatRuleDraft, anchor: string) {
  const frequency = repeatFrequency(rule);
  const ordinal = frequency === "month" && rule.monthlyPattern === "weekday_ordinal";
  const weekdays =
    rule.preset === "weekdays"
      ? [1, 2, 3, 4, 5]
      : ordinal
        ? [rule.monthWeekday]
        : frequency === "week"
          ? rule.weekdays.length
            ? [...rule.weekdays].sort((a, b) => a - b)
            : [planWeekday(anchor)]
          : [];
  return {
    preset: rule.preset,
    frequency,
    interval: rule.preset === "custom" ? rule.interval : 1,
    weekdays,
    monthly_pattern: ordinal ? "weekday_ordinal" : "day_of_month",
    month_ordinal: ordinal ? rule.monthOrdinal : null,
    end_kind: rule.end,
    end_date: rule.end === "on" ? rule.endDate : null,
    end_count: rule.end === "after" ? rule.endCount : null,
  };
}

export function repeatWeekdayLabel(
  weekday: number,
  locale: string,
  width: "short" | "long" = "short",
) {
  const monday = Date.UTC(2028, 1, 28);
  return new Intl.DateTimeFormat(locale, { weekday: width, timeZone: "UTC" }).format(
    new Date(monday + (weekday - 1) * 86_400_000),
  );
}
