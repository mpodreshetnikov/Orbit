import { expect, it } from "vitest";
import type { WorkReportRow, WorkSlice } from "@/hooks/use-time-reports";
import type { TimeWorkspace } from "@/hooks/use-time-workspace";
import { readReportOptions } from "./time-report-model";
import { drilldown, reportQuery } from "./time-report-scope";

const data = {
  workspace: { id: "family" },
  me: { id: "mine" },
  teams: [{ id: "home" }, { id: "work" }],
  members: [
    { id: "m1", kind: "human" },
    { id: "m2", kind: "human" },
  ],
  links: [
    { member_id: "m1", team_id: "home" },
    { member_id: "m2", team_id: "work" },
  ],
} as TimeWorkspace;
const period = { from: "2028-02-29", to: "2028-02-29" };
const row = {
  group_id: "pr1",
  title: "Project",
  seconds: 900,
  source_seconds: { timer: 900, manual: 0, from_plan: 0 },
} satisfies WorkReportRow;

it("keeps an explicit member in the team scope and does not widen a stale selection", () => {
  for (const id of ["past-member", "m2"]) {
    expect(
      reportQuery(
        data,
        period,
        "UTC",
        readReportOptions(new URLSearchParams(`scope=team&team=home&member=${id}`)),
      ),
    ).toBeUndefined();
  }
  const selected = reportQuery(
    data,
    period,
    "UTC",
    readReportOptions(new URLSearchParams("scope=team&team=home&member=m1")),
  );
  expect(selected).toMatchObject({ members: ["m1"], filters: { team_ids: ["home"] } });
});

it("does not mix in projectless intervals on a project detail", () => {
  const input = reportQuery(data, period, "UTC", readReportOptions(new URLSearchParams()))!;
  expect(drilldown(input, row, row.title).input.filters).toMatchObject({
    include_no_project: false,
    project_ids: ["pr1"],
  });
});

it("keeps differently titled orphaned records in a single group without a task ID", () => {
  const input = reportQuery(
    data,
    period,
    "UTC",
    readReportOptions(new URLSearchParams("group=task")),
  )!;
  const scope = drilldown(input, { ...row, group_id: null, title: null }, "No task");
  const orphaned = {
    task_id_snapshot: null,
    task_title_snapshot: "Previously tracked task",
  } as WorkSlice;
  expect(scope.include?.(orphaned)).toBe(true);
  expect(scope.include?.({ ...orphaned, task_id_snapshot: "task" })).toBe(false);
});
