import type { TimeWorkspace } from "@/hooks/use-time-workspace";
import type { ReportInput, WorkReportRow, WorkSlice } from "@/hooks/use-time-reports";
import {
  reportBounds,
  validReportPeriod,
  type ReportOptions,
  type ReportPeriod,
} from "./time-report-model";
import type { RecordScope } from "./time-report-records";

export function reportQuery(
  data: TimeWorkspace,
  period: ReportPeriod,
  zone: string,
  options: ReportOptions,
): ReportInput | undefined {
  if (
    !validReportPeriod(period) ||
    (options.scope === "team" && !data.teams.some(({ id }) => id === options.team))
  )
    return undefined;
  const scopedMember = options.scope === "me" ? data.me.id : options.member;
  if (options.scope !== "me" && scopedMember) {
    const member = data.members.find(({ id, kind }) => id === scopedMember && kind === "human");
    const inTeam =
      options.scope !== "team" ||
      data.links.some((link) => link.team_id === options.team && link.member_id === scopedMember);
    if (!member || !inTeam) return undefined;
  }
  const members = scopedMember ? [scopedMember] : [];
  return {
    workspaceId: data.workspace.id,
    members,
    ...reportBounds(period, zone),
    group: options.group,
    filters: {
      time_zone: zone,
      team_ids: options.scope === "team" ? [options.team] : undefined,
      direction_ids: options.direction ? [options.direction] : undefined,
      exclude_project_ids: options.excluded,
      include_no_project: options.noProject,
      sources: options.source ? [options.source] : undefined,
      unplanned_only: options.unplanned,
      needs_review_only: options.review,
    },
  };
}

function matchesGroup(slice: WorkSlice, group: ReportInput["group"]) {
  return group !== "member" && slice[`${group}_id_snapshot`] === null;
}

export function drilldown(input: ReportInput, row: WorkReportRow, label: string): RecordScope {
  if (!row.group_id) return { input, label, include: (slice) => matchesGroup(slice, input.group) };
  return input.group === "member"
    ? { input: { ...input, members: [row.group_id] }, label }
    : {
        input: {
          ...input,
          filters: {
            ...input.filters,
            [`${input.group}_ids`]: [row.group_id],
            ...(input.group === "project" ? { include_no_project: false } : {}),
          },
        },
        label,
      };
}
