import { describe, expect, it } from "vitest";
import { repeatRuleFields, type RepeatRuleDraft } from "./week-repeat-model";

const draft: RepeatRuleDraft = {
  preset: "custom",
  frequency: "month",
  interval: 3,
  weekdays: [5, 1],
  monthlyPattern: "weekday_ordinal",
  monthOrdinal: 5,
  monthWeekday: 7,
  end: "after",
  endDate: "2030-01-01",
  endCount: 6,
};

describe("recurrence rule fields", () => {
  it("keeps only the selected ordinal weekday and count for a monthly custom rule", () => {
    expect(repeatRuleFields(draft, "2028-02-29")).toEqual({
      preset: "custom",
      frequency: "month",
      interval: 3,
      weekdays: [7],
      monthly_pattern: "weekday_ordinal",
      month_ordinal: 5,
      end_kind: "after",
      end_date: null,
      end_count: 6,
    });
  });

  it("falls back to the anchor weekday when a weekly selection is cleared", () => {
    expect(
      repeatRuleFields({ ...draft, preset: "weekly", weekdays: [], end: "never" }, "2028-02-29"),
    ).toEqual({
      preset: "weekly",
      frequency: "week",
      interval: 1,
      weekdays: [2],
      monthly_pattern: "day_of_month",
      month_ordinal: null,
      end_kind: "never",
      end_date: null,
      end_count: null,
    });
  });

  it("uses the weekday preset and the end date independently of hidden custom controls", () => {
    expect(repeatRuleFields({ ...draft, preset: "weekdays", end: "on" }, "2028-02-26")).toEqual({
      preset: "weekdays",
      frequency: "week",
      interval: 1,
      weekdays: [1, 2, 3, 4, 5],
      monthly_pattern: "day_of_month",
      month_ordinal: null,
      end_kind: "on",
      end_date: "2030-01-01",
      end_count: null,
    });
  });

  it("sorts explicitly selected weekdays without changing the editable selection", () => {
    const weekdays = [5, 1, 3];
    expect(repeatRuleFields({ ...draft, frequency: "week", weekdays }, "2028-02-29")).toMatchObject(
      {
        frequency: "week",
        weekdays: [1, 3, 5],
        monthly_pattern: "day_of_month",
        month_ordinal: null,
      },
    );
    expect(weekdays).toEqual([5, 1, 3]);
  });

  it.each(["daily", "monthly", "yearly"] as const)(
    "omits hidden weekdays for a %s rule",
    (preset) => {
      expect(
        repeatRuleFields({ ...draft, preset, monthlyPattern: "day_of_month" }, "2028-02-29"),
      ).toMatchObject({
        preset,
        weekdays: [],
        monthly_pattern: "day_of_month",
        month_ordinal: null,
      });
    },
  );
});
