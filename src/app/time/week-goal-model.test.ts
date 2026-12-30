import { expect, it } from "vitest";
import { achievedInGoalWeek, goalReviewWeek, goalWeekStart } from "./week-goal-model";

it.each([
  ["2027-01-03T17:59:59Z", undefined],
  ["2027-01-03T18:00:00Z", "2026-12-28"],
  ["2027-01-04T00:00:00Z", "2026-12-28"],
  ["2027-01-04T11:59:59Z", "2026-12-28"],
  ["2027-01-04T12:00:00Z", undefined],
  ["2027-01-05T08:00:00Z", undefined],
  ["2027-01-02T18:00:00Z", undefined],
])("offers a review only in the Sunday evening and Monday morning windows (%s)", (clock, week) => {
  expect(goalReviewWeek("UTC", new Date(clock))).toBe(week);
});

it("uses the workspace's local Monday and treats a goal with no completion as unachieved", () => {
  const boundary = new Date("2027-01-03T15:00:00Z");
  expect(goalWeekStart("Asia/Tokyo", boundary)).toBe("2027-01-04");
  expect(goalWeekStart("UTC", boundary)).toBe("2026-12-28");
  expect(goalReviewWeek("Asia/Tokyo", boundary)).toBe("2026-12-28");
  expect(achievedInGoalWeek(null, "2026-12-28", "Asia/Tokyo")).toBe(false);
});
