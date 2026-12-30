import { describe, expect, it } from "vitest";
import type { TimePlan } from "@/hooks/use-time-plans";
import { packTimedSlots, planTotals, weekDates } from "./week-plan-model";

function slot(fields: Partial<TimePlan>): TimePlan {
  return {
    id: "one",
    time_mode: "timed",
    plan_date: "2028-02-29",
    starts_at: fields.time_mode && fields.time_mode !== "timed" ? null : "2028-02-29T09:00:00Z",
    duration_minutes: fields.time_mode && fields.time_mode !== "timed" ? null : 30,
    estimate_minutes: null,
    canceled_at: null,
    completed_at: null,
    ...fields,
  } as TimePlan;
}

describe("week planner", () => {
  it("keeps leap day inside a Monday-to-Sunday civil week", () => {
    expect(weekDates("2028-03-01")).toEqual([
      "2028-02-28",
      "2028-02-29",
      "2028-03-01",
      "2028-03-02",
      "2028-03-03",
      "2028-03-04",
      "2028-03-05",
    ]);
  });

  it("counts date-only estimates and timed duration while excluding canceled and all-day effort", () => {
    expect(
      planTotals([
        slot({ duration_minutes: 60, estimate_minutes: 120, completed_at: "done" }),
        slot({ time_mode: "date_only", estimate_minutes: 45 }),
        slot({ time_mode: "date_only", estimate_minutes: null }),
        slot({ time_mode: "all_day", estimate_minutes: null }),
        slot({ time_mode: "all_day", estimate_minutes: 75 }),
        slot({ duration_minutes: 90, canceled_at: "canceled" }),
      ]),
    ).toEqual({ minutes: 105, unestimated: 2, done: 1, total: 5 });
  });

  it("reuses a lane when a simultaneous event has ended without affecting a later group", () => {
    const slots = [
      slot({ id: "long", duration_minutes: 120 }),
      slot({ id: "short", starts_at: "2028-02-29T09:30:00Z" }),
      slot({ id: "next", starts_at: "2028-02-29T10:00:00Z" }),
      slot({ id: "solo", starts_at: "2028-02-29T11:00:00Z" }),
    ];
    expect(packTimedSlots(slots, "UTC").map(({ lane, lanes }) => [lane, lanes])).toEqual([
      [0, 2],
      [1, 2],
      [1, 2],
      [0, 1],
    ]);
  });

  it("keeps the start date and clips a slot past local midnight", () => {
    const [layout] = packTimedSlots(
      [slot({ starts_at: "2028-02-29T16:30:00Z", duration_minutes: 60 })],
      "Asia/Bangkok",
    );
    expect(layout).toMatchObject({ start: 1410, end: 1440, continues: true });
  });

  it("lays out a spring-forward slot using the local labels while preserving real effort", () => {
    const plan = slot({
      plan_date: "2026-03-29",
      starts_at: "2026-03-29T00:45:00Z",
      duration_minutes: 30,
    });
    const [layout] = packTimedSlots([plan], "Europe/Berlin");
    expect(layout).toMatchObject({ start: 105, end: 195 });
    expect(planTotals([plan]).minutes).toBe(30);
  });

  it("distinguishes an estimate from a time and ignores incomplete scale entries", () => {
    const flexible = slot({ time_mode: "date_only", estimate_minutes: 20 });
    expect(planTotals([flexible])).toEqual({ minutes: 20, total: 1, done: 0, unestimated: 0 });
    expect(packTimedSlots([flexible, slot({ duration_minutes: null })], "UTC")).toEqual([]);
  });

  it("ends at midnight without suggesting another day of work", () => {
    const late = slot({ starts_at: "2028-02-29T23:30:00Z" });
    const earlier = slot({ id: "morning", starts_at: "2028-02-29T07:05:00Z" });
    expect(packTimedSlots([late, earlier], "UTC")).toMatchObject([
      { start: 425, end: 455, continues: false, lane: 0, lanes: 1 },
      { start: 1410, end: 1440, continues: false, lane: 0, lanes: 1 },
    ]);
  });

  it("keeps a short event legible and reuses the first free column within its group", () => {
    const events = [
      slot({ id: "break", starts_at: "2028-02-29T09:05:00Z", duration_minutes: 1 }),
      slot({ id: "midday", starts_at: "2028-02-29T12:00:00Z" }),
      slot({ id: "brief", duration_minutes: 2 }),
      slot({ id: "later", starts_at: "2028-02-29T09:25:00Z" }),
      slot({ id: "early", starts_at: "2028-02-29T08:00:00Z" }),
      slot({ id: "long", duration_minutes: 25 }),
    ];
    expect(packTimedSlots(events, "UTC").map(({ id, lane, lanes }) => [id, lane, lanes])).toEqual([
      ["early", 0, 1],
      ["long", 0, 3],
      ["brief", 1, 3],
      ["break", 2, 3],
      ["later", 0, 1],
      ["midday", 0, 1],
    ]);
  });

  it("places another event in the left column while a longer right event is still running", () => {
    const events = [
      slot({ id: "first" }),
      slot({ id: "second", starts_at: "2028-02-29T09:15:00Z", duration_minutes: 90 }),
      slot({ id: "third", starts_at: "2028-02-29T09:30:00Z" }),
    ];
    expect(packTimedSlots(events, "UTC").map(({ lane, lanes }) => [lane, lanes])).toEqual([
      [0, 2],
      [1, 2],
      [0, 2],
    ]);
  });

  it("preserves visible duration during a repeated hour in Berlin", () => {
    const plan = slot({ plan_date: "2026-10-25", starts_at: "2026-10-25T00:45:00Z" });
    expect(packTimedSlots([plan], "Europe/Berlin")).toMatchObject([
      { start: 165, end: 195, continues: false },
    ]);
    expect(packTimedSlots([{ ...plan, duration_minutes: 60 }], "Europe/Berlin")).toMatchObject([
      { start: 165, end: 225, continues: false },
    ]);
  });
});
