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
    { id: "agent", kind: "agent" },
  ],
  links: [
    { member_id: "m1", team_id: "home" },
    { member_id: "m2", team_id: "work" },
    { member_id: "agent", team_id: "home" },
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
  for (const id of ["past-member", "m2", "agent"]) {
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

it("rejects invalid date ranges, unknown teams and workspace-level agent selections", () => {
  const personal = readReportOptions(new URLSearchParams());
  expect(
    reportQuery(data, { from: "2028-02-30", to: "2028-03-01" }, "UTC", personal),
  ).toBeUndefined();
  expect(
    reportQuery(data, period, "UTC", { ...personal, scope: "team", team: "missing" }),
  ).toBeUndefined();
  expect(
    reportQuery(data, period, "UTC", { ...personal, scope: "workspace", member: "agent" }),
  ).toBeUndefined();
});

it("uses the current member for personal scope even if another member or team remains in the URL", () => {
  const options = readReportOptions(new URLSearchParams("scope=me&member=m1&team=home"));
  expect(reportQuery(data, period, "UTC", options)).toEqual({
    workspaceId: "family",
    from: "2028-02-29T00:00:00.000Z",
    to: "2028-03-01T00:00:00.000Z",
    group: "project",
    members: ["mine"],
    filters: {
      time_zone: "UTC",
      team_ids: undefined,
      direction_ids: undefined,
      exclude_project_ids: [],
      include_no_project: true,
      sources: undefined,
      unplanned_only: false,
      needs_review_only: false,
    },
  });
});

it("keeps all authorized members unless a valid narrower scope is requested", () => {
  const options = readReportOptions(new URLSearchParams("scope=workspace"));
  expect(reportQuery(data, period, "UTC", options)?.members).toEqual([]);
  expect(reportQuery(data, period, "UTC", { ...options, member: "m2" })?.members).toEqual(["m2"]);
  expect(
    reportQuery(data, period, "UTC", { ...options, scope: "team", team: "home" }),
  ).toMatchObject({ members: [], filters: { team_ids: ["home"] } });
});

it("carries explicit filters and local-day boundaries into the report request", () => {
  const options = readReportOptions(
    new URLSearchParams(
      "scope=team&team=home&member=m1&group=direction&direction=cleaning&exclude=first&exclude=second&without_empty=1&source=manual&unplanned=1&review=1",
    ),
  );
  expect(reportQuery(data, period, "America/New_York", options)).toEqual({
    workspaceId: "family",
    from: "2028-02-29T05:00:00.000Z",
    to: "2028-03-01T05:00:00.000Z",
    group: "direction",
    members: ["m1"],
    filters: {
      time_zone: "America/New_York",
      team_ids: ["home"],
      direction_ids: ["cleaning"],
      exclude_project_ids: ["first", "second"],
      include_no_project: false,
      sources: ["manual"],
      unplanned_only: true,
      needs_review_only: true,
    },
  });
});

it("replaces the member on a member drilldown and preserves filters on a non-project group", () => {
  const options = readReportOptions(
    new URLSearchParams("scope=workspace&group=member&source=timer"),
  );
  const memberInput = reportQuery(data, period, "UTC", options)!;
  const missing = drilldown(memberInput, { ...row, group_id: null }, "Missing member");
  const extraFields = { ...({ member_id: "m1" } as WorkSlice), member_id_snapshot: null };
  expect(missing.include?.(extraFields)).toBe(false);
  expect(drilldown(memberInput, { ...row, group_id: "m2" }, "Member name")).toEqual({
    input: { ...memberInput, members: ["m2"] },
    label: "Member name",
  });
  const directionInput = reportQuery(data, period, "UTC", { ...options, group: "direction" })!;
  expect(drilldown(directionInput, { ...row, group_id: "cleaning" }, "Cleaning")).toEqual({
    input: {
      ...directionInput,
      filters: { ...directionInput.filters, direction_ids: ["cleaning"] },
    },
    label: "Cleaning",
  });
});
