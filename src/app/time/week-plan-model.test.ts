import { describe, expect, it } from "vitest";
import type { TimePlan } from "@/hooks/use-time-plans";
import {
  effortMinutes,
  makePlanSlots,
  sortPlanSlots,
  packTimedSlots,
  planAppearsOn,
  planTotals,
  weekDates,
} from "./week-plan-model";

function slot(fields: Partial<TimePlan>): TimePlan {
  return {
    id: "one",
    source: "native",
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
  it.each(["2028-03-01", "2028-03-05"])("keeps leap day inside the week containing %s", (date) => {
    expect(weekDates(date)).toEqual([
      "2028-02-28",
      "2028-02-29",
      "2028-03-01",
      "2028-03-02",
      "2028-03-03",
      "2028-03-04",
      "2028-03-05",
    ]);
  });

  it.each(["native", "calendar"])(
    "shows a multi-day all-day %s plan up to its exclusive end",
    (source) => {
      const plan = slot({ source, time_mode: "all_day", span_days: 3 });

      expect(planAppearsOn(plan, "2028-02-28")).toBe(false);
      expect(planAppearsOn(plan, "2028-02-29")).toBe(true);
      expect(planAppearsOn(plan, "2028-03-02")).toBe(true);
      expect(planAppearsOn(plan, "2028-03-03")).toBe(false);
    },
  );

  it("limits a plan without span metadata to its start day", () => {
    const plan = slot({ source: "native", time_mode: "all_day" });

    expect(planAppearsOn(plan, "2028-02-29")).toBe(true);
    expect(planAppearsOn(plan, "2028-03-01")).toBe(false);
  });

  it("keeps a timed calendar event on its start date even with span metadata", () => {
    const plan = slot({ source: "calendar", time_mode: "timed", span_days: 3 });

    expect(planAppearsOn(plan, "2028-02-29")).toBe(true);
    expect(planAppearsOn(plan, "2028-03-01")).toBe(false);
  });

  it("counts date-only estimates and timed duration while excluding canceled and all-day effort", () => {
    expect(
      planTotals([
        slot({ id: "timed", duration_minutes: 60, estimate_minutes: 120, completed_at: "done" }),
        slot({ id: "timed", duration_minutes: 60, estimate_minutes: 120, completed_at: "done" }),
        slot({ id: "estimated", time_mode: "date_only", estimate_minutes: 45 }),
        slot({ id: "without-estimate", time_mode: "date_only", estimate_minutes: null }),
        slot({ id: "all-day", time_mode: "all_day", estimate_minutes: null }),
        slot({ id: "all-day-estimate", time_mode: "all_day", estimate_minutes: 75 }),
        slot({ id: "estimated-zero", time_mode: "date_only", estimate_minutes: 0 }),
        slot({ id: "canceled", duration_minutes: 90, canceled_at: "canceled" }),
        slot({ id: "trashed", duration_minutes: 90, deleted_at: "removed" }),
      ]),
    ).toEqual({ minutes: 105, unestimated: 2, done: 1, total: 6 });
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

  it("uses the plan's own time zone when packing without a display time zone", () => {
    const plan = slot({ time_zone: "Asia/Bangkok" });
    expect(packTimedSlots([plan])).toMatchObject([{ start: 960, end: 990 }]);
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
    const incomplete = slot({ duration_minutes: null, estimate_minutes: 20 });
    expect(effortMinutes(incomplete)).toBe(0);
    expect(packTimedSlots([flexible, incomplete], "UTC")).toEqual([]);
  });

  it("ends at midnight without suggesting another day of work", () => {
    const late = slot({ starts_at: "2028-02-29T23:30:00Z" });
    const earlier = slot({ id: "morning", starts_at: "2028-02-29T07:05:00Z" });
    expect(packTimedSlots([late, earlier], "UTC")).toMatchObject([
      { start: 425, end: 455, continues: false, lane: 0, lanes: 1 },
      { start: 1410, end: 1440, continues: false, lane: 0, lanes: 1 },
    ]);
    expect(packTimedSlots([late], "UTC", "2028-03-01")).toEqual([]);
    expect(packTimedSlots([late], "UTC", "2028-02-28")).toEqual([]);
  });

  it("only continues a slot through each day actually crossed during a spring-forward", () => {
    const plan = slot({
      plan_date: "2028-03-11",
      starts_at: "2028-03-12T04:00:00Z",
      duration_minutes: 1440,
      time_zone: "America/New_York",
    });
    expect(packTimedSlots([plan], undefined, "2028-03-11")).toMatchObject([
      { start: 1380, end: 1440, continues: true },
    ]);
    expect(packTimedSlots([plan], undefined, "2028-03-12")).toMatchObject([
      { start: 0, end: 1440, continues: false, continuation: true },
    ]);
    expect(packTimedSlots([plan], undefined, "2028-03-13")).toEqual([]);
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

describe("agenda slot presentation", () => {
  const workspace = {
    me: { id: "me" },
    teams: [
      { id: "a", name: "Athletics", key: "RUN", color_index: 2, archived_at: null },
      { id: "b", name: "Studio", key: "ART", color_index: 1, archived_at: null },
    ],
    links: [
      { member_id: "me", team_role: "team_admin", team_id: "a" },
      { member_id: "me", team_role: "member", team_id: "b" },
      { member_id: "other", team_role: "team_admin", team_id: "b" },
    ],
  } as Parameters<typeof makePlanSlots>[1];
  const tasks = {
    tasks: [
      { id: "t", number: 3, title: "Stretch", project_id: "p", direction_id: "d", priority: 2 },
    ],
  } as Parameters<typeof makePlanSlots>[2];
  const catalog = {
    projects: [{ id: "p", name: "Fitness", color_index: 0 }],
    directions: [{ id: "d", name: "Recovery" }],
  } as Parameters<typeof makePlanSlots>[3];

  it("uses the current member's team rights and respects read-only overrides", () => {
    const [admin, mine, member, locked] = makePlanSlots(
      [
        slot({ team_id: "a", member_id: "other", task_id: "t", title: null }),
        slot({ team_id: "b", member_id: "me", task_id: "t", title: "Personal note" }),
        slot({ team_id: "b", member_id: "other" }),
        slot({ team_id: "a", member_id: "me", is_read_only: true, title: "Meeting" }),
      ],
      workspace,
      tasks,
      catalog,
    );
    expect(admin).toMatchObject({
      editable: true,
      identifier: "RUN-3",
      title: "Stretch",
      teamName: "Athletics",
      projectName: "Fitness",
      directionName: "Recovery",
      color: 0,
      task: tasks!.tasks[0],
    });
    expect(mine).toMatchObject({
      editable: true,
      title: "Personal note",
      identifier: "ART-3",
      teamName: "Studio",
    });
    expect(member).toMatchObject({
      editable: false,
      color: 1,
      identifier: undefined,
      projectName: undefined,
      title: undefined,
    });
    expect(locked).toMatchObject({ editable: false, title: "Meeting", color: 2 });
    const [pending] = makePlanSlots([admin.plan], workspace);
    expect(pending).toMatchObject({
      title: undefined,
      task: undefined,
      color: 2,
      projectName: undefined,
    });
  });

  it("does not allow modifying slots from an absent or archived team", () => {
    const [missing, archived] = makePlanSlots(
      [slot({ team_id: "missing", member_id: "me" }), slot({ team_id: "a", member_id: "me" })],
      {
        ...workspace,
        teams: [{ ...workspace.teams[0], archived_at: "2028-02-01T00:00:00Z" }],
      },
    );
    expect(missing.editable).toBe(false);
    expect(archived.editable).toBe(false);
  });

  it("masks private calendar titles and applies calendar write permissions", () => {
    const ownEvent = slot({
      source: "calendar",
      member_id: "me",
      team_id: "a",
      title: "Appointment",
    });
    const calendar = {
      link_id: "link",
      calendar_id: "calendar",
      state: "active",
      can_write: true,
      visible_in_view: true,
    };
    const [privateEvent, restricted, writable, teammate, native] = makePlanSlots(
      [
        { ...ownEvent, calendarMasked: true },
        { ...ownEvent, calendar: { ...calendar, can_write: false } },
        { ...ownEvent, calendar },
        { ...ownEvent, member_id: "other" },
        {
          ...ownEvent,
          source: "native",
          member_id: "other",
          calendar: { ...calendar, can_write: false },
        },
      ],
      workspace,
      tasks,
      catalog,
      "Occupied",
    );

    expect(privateEvent).toMatchObject({ title: "Occupied", editable: false });
    expect(restricted).toMatchObject({ title: "Appointment", editable: false });
    expect(writable).toMatchObject({ title: "Appointment", editable: true });
    expect(teammate).toMatchObject({ title: "Appointment", editable: false });
    expect(native).toMatchObject({ title: "Appointment", editable: true });
  });

  it("places plans without a project last regardless of name or manual position", () => {
    const [standalone, zoology, astronomy] = makePlanSlots(
      [
        slot({ id: "standalone", sort_order: 1 }),
        slot({ id: "zoology", sort_order: 2, task_id: "t" }),
        slot({ id: "astronomy", sort_order: 3, task_id: "t" }),
      ],
      workspace,
      tasks,
      catalog,
    );
    zoology.projectName = "Zoology";
    astronomy.projectName = "Astronomy";

    expect(
      sortPlanSlots([standalone, zoology, astronomy], "project", "en").map(({ plan }) => plan.id),
    ).toEqual(["astronomy", "zoology", "standalone"]);
  });

  it("uses manual position to break priority and collated project-name ties", () => {
    const [later, earlier] = makePlanSlots(
      [slot({ id: "later", sort_order: 2 }), slot({ id: "earlier", sort_order: 1 })],
      workspace,
    );
    later.projectName = "Café";
    earlier.projectName = "Cafe\u0301";
    const ids = (sort: Parameters<typeof sortPlanSlots>[1]) =>
      sortPlanSlots([later, earlier], sort, "en").map(({ plan }) => plan.id);

    expect(ids("priority")).toEqual(["earlier", "later"]);
    expect(ids("project")).toEqual(["earlier", "later"]);
  });

  it("orders by the selected field only and breaks ties by position then ID", () => {
    const rows = makePlanSlots(
      [
        slot({ id: "a", sort_order: 3, priority_override: 1, starts_at: "2028-02-29T11:00:00Z" }),
        slot({ id: "b", sort_order: 2, task_id: "t", priority_override: null }),
        slot({ id: "d", sort_order: 1, task_id: "t", priority_override: 0, starts_at: null }),
        slot({ id: "c", sort_order: 1, priority_override: null, starts_at: null }),
      ],
      workspace,
      tasks,
      catalog,
    );
    rows[2].projectName = "Art";
    const ids = (order: Parameters<typeof sortPlanSlots>[1], input = rows) =>
      sortPlanSlots(input, order, "en")
        .map(({ plan }) => plan.id)
        .join("");
    expect(ids("manual")).toBe("cdba");
    expect(ids("priority")).toBe("abcd");
    expect(ids("priority", [...rows].reverse())).toBe("abcd");
    expect(ids("time")).toBe("cdba");
    expect(ids("project")).toBe("dbca");
    expect(ids("project", [...rows].reverse())).toBe("dbca");
    expect(ids("time", [...rows].reverse())).toBe("cdba");
    rows[0].plan.starts_at = "2028-02-29T08:00:00Z";
    expect(ids("time")).toBe("cdab");
    expect(ids("manual")).toBe("cdba");
    expect(rows.map(({ plan }) => plan.id)).toEqual(["a", "b", "d", "c"]);
  });
});
