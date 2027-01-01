"use client";

import { useMutation, useQuery } from "@tanstack/react-query";
import { createClient } from "@/lib/supabase";
import type { Database, Json } from "@/types/database";
import { authorization, useTimeUserId } from "./use-time-workspace";

export const timeReportsKey = "time-reports";
export type WorkGroup = "project" | "direction" | "task" | "team" | "member";
export type WorkSource = "timer" | "manual" | "from_plan";
export type WorkReportRow = {
  group_id: string | null;
  title: string | null;
  seconds: number;
  source_seconds: Record<WorkSource, number>;
};
export type WorkReport = {
  total_seconds: number;
  overlap_seconds: number;
  sum_by_task_seconds: number;
  active_days: number;
  task_count: number;
  has_running: boolean;
  source_seconds: Record<WorkSource, number>;
  rows: WorkReportRow[];
  days: { day: string; seconds: number }[];
};
type SliceRow = Database["public"]["Functions"]["time_interval_slices"]["Returns"][number];
type NullableSliceField =
  | "title"
  | "note"
  | "plan_id"
  | "task_id"
  | "team_id_snapshot"
  | "team_name_snapshot"
  | "project_id_snapshot"
  | "project_name_snapshot"
  | "direction_id_snapshot"
  | "direction_name_snapshot"
  | "task_id_snapshot"
  | "task_title_snapshot"
  | "task_identifier_snapshot";
export type WorkSlice = Omit<SliceRow, NullableSliceField | "source"> &
  Record<NullableSliceField, string | null> & { source: WorkSource };

export type ReportInput = {
  workspaceId: string;
  members: string[];
  from: string;
  to: string;
  filters: Record<string, Json | undefined>;
  group: WorkGroup;
};

function args(input: ReportInput) {
  return {
    p_member_ids: input.members,
    p_from: input.from,
    p_to: input.to,
    p_filter: { ...input.filters, workspace_id: input.workspaceId },
  };
}

export function useTimeWorkReport(input?: ReportInput) {
  const userId = useTimeUserId();
  return useQuery<WorkReport>({
    queryKey: [timeReportsKey, userId, input?.workspaceId, "report", input],
    enabled: Boolean(userId && input),
    retry: false,
    gcTime: 0,
    refetchInterval: ({ state }) => (state.data?.has_running ? 15_000 : undefined),
    queryFn: async ({ signal }): Promise<WorkReport> => {
      const db = createClient();
      const auth = await authorization(db, userId);
      const { data, error } = await db
        .rpc("time_report", { ...args(input!), p_group_by: input!.group })
        .abortSignal(signal)
        .setHeader("Authorization", auth);
      if (
        error ||
        !data ||
        typeof data !== "object" ||
        Array.isArray(data) ||
        !("total_seconds" in data)
      )
        throw new Error("Could not load time report");
      return data as WorkReport;
    },
  });
}

async function readSlices(
  input: ReportInput,
  userId: string | null | undefined,
  from: number,
  size: number,
  signal?: AbortSignal,
) {
  const db = createClient();
  const auth = await authorization(db, userId);
  const query = db
    .rpc("time_interval_slices", args(input))
    .range(from, from + size - 1)
    .setHeader("Authorization", auth);
  const { data, error } = await (signal ? query.abortSignal(signal) : query);
  if (error || !data) throw new Error("Could not load time records");
  return data as WorkSlice[];
}

export function useTimeWorkSlices(input: ReportInput | undefined, page: number, size: number) {
  const userId = useTimeUserId();
  return useQuery({
    queryKey: [timeReportsKey, userId, input?.workspaceId, "slices", input, page, size],
    enabled: Boolean(userId && input),
    retry: false,
    gcTime: 0,
    queryFn: ({ signal }) => readSlices(input!, userId, page * size, size, signal),
  });
}

export class TimeExportLimit extends Error {}

export function useTimeExportSlices(workspaceId: string) {
  const userId = useTimeUserId();
  return useMutation({
    mutationKey: [timeReportsKey, userId, workspaceId, "export"],
    networkMode: "always",
    retry: false,
    gcTime: 0,
    mutationFn: async (input: ReportInput) => {
      const size = 500;
      const rows: WorkSlice[] = [];
      for (let offset = 0; ; offset += size) {
        const page = await readSlices(input, userId, offset, size);
        if (rows.length + page.length > 50_000) throw new TimeExportLimit();
        rows.push(...page);
        if (page.length < size) return rows;
      }
    },
  });
}

export function useTimeAuditExport(workspaceId: string) {
  const userId = useTimeUserId();
  return useMutation({
    networkMode: "always",
    retry: false,
    gcTime: 0,
    mutationFn: async ({
      input,
      format,
      rowCount,
    }: {
      input: ReportInput;
      format: "csv" | "pdf";
      rowCount: number;
    }) => {
      const db = createClient();
      const auth = await authorization(db, userId);
      const { error } = await db
        .rpc("time_audit_report_export", {
          p_workspace_id: workspaceId,
          p_from: input.from,
          p_to: input.to,
          p_filter: { ...input.filters, workspace_id: workspaceId, member_ids: input.members },
          p_format: format,
          p_row_count: rowCount,
        })
        .setHeader("Authorization", auth);
      if (error) throw new Error("Could not record the report export");
    },
  });
}
