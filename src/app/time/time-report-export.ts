import type { WorkSlice } from "@/hooks/use-time-reports";
import { zonedIso } from "@/lib/mcp/zoned-time";

type Cell = string | number | boolean | null | undefined;

export function reportCsv(rows: Cell[][]) {
  const records = rows.map((row) =>
    row
      .map((value) => {
        const text = value == null ? "" : String(value);
        const safe =
          typeof value === "string" && /^(?:[\s\u200B\uFEFF]*[=+\-@＝＋－＠]|[\t\r\n])/u.test(text)
            ? `'${text}`
            : text;
        return `"${safe.replaceAll('"', '""')}"`;
      })
      .join(";"),
  );
  return `\uFEFF${records.join("\r\n")}\r\n`;
}

export function downloadReportCsv(filename: string, rows: Cell[][]) {
  const url = URL.createObjectURL(new Blob([reportCsv(rows)], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export const csvHeader = [
  "project",
  "direction",
  "task",
  "start",
  "end",
  "duration",
  "team",
  "task_identifier",
  "member",
  "source",
  "is_parallel",
  "is_edited",
  "duration_seconds",
  "time_zone",
  "note",
  "interval_id",
  "session_id",
  "slice_date",
];

function hourMinutes(seconds: number) {
  const minutes = Math.floor(seconds / 60);
  return `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, "0")}`;
}

function localStamp(instant: string, zone: string) {
  return zonedIso(instant, zone)?.slice(0, 19).replace("T", " ") ?? instant;
}

function rowTitle(row: WorkSlice) {
  return row.task_title_snapshot ?? row.title;
}

export function workRecordRows(rows: WorkSlice[], members: Record<string, string>): Cell[][] {
  return rows.map((row) => [
    row.project_name_snapshot,
    row.direction_name_snapshot,
    rowTitle(row),
    localStamp(row.start_at, row.tz),
    localStamp(row.end_at, row.tz),
    hourMinutes(row.duration_seconds),
    row.team_name_snapshot,
    row.task_identifier_snapshot,
    members[row.member_id] ?? "",
    row.source,
    row.is_parallel,
    row.is_edited,
    row.duration_seconds,
    row.tz,
    row.note,
    row.interval_id,
    row.session_id,
    row.day,
  ]);
}

function unionSeconds(intervals: WorkSlice[]) {
  const ordered = [...intervals].sort((a, b) => Date.parse(a.start_at) - Date.parse(b.start_at));
  let coveredThrough = -Infinity;
  let total = 0;
  for (const row of ordered) {
    const start = Date.parse(row.start_at);
    const end = Date.parse(row.end_at);
    total += Math.max(0, end - Math.max(start, coveredThrough));
    coveredThrough = Math.max(end, coveredThrough);
  }
  return Math.floor(total / 1000);
}

function labels(rows: WorkSlice[], get: (row: WorkSlice) => string | null) {
  return [...new Set(rows.map(get).filter(Boolean))].join(", ");
}

export function workSummaryRows(rows: WorkSlice[], members: Record<string, string>): Cell[][] {
  const groups = new Map<string, WorkSlice[]>();
  for (const row of rows) {
    const key = JSON.stringify([
      row.day,
      row.task_id_snapshot ?? row.task_identifier_snapshot ?? rowTitle(row),
    ]);
    const existing = groups.get(key) ?? [];
    existing.push(row);
    groups.set(key, existing);
  }
  return [...groups.values()].map((group) => {
    const groupedMembers = new Map<string, WorkSlice[]>();
    for (const row of group) {
      const existing = groupedMembers.get(row.member_id) ?? [];
      existing.push(row);
      groupedMembers.set(row.member_id, existing);
    }
    const seconds = [...groupedMembers.values()].reduce(
      (total, items) => total + unionSeconds(items),
      0,
    );
    return [
      labels(group, (row) => row.project_name_snapshot),
      labels(group, (row) => row.direction_name_snapshot),
      labels(group, rowTitle),
      null,
      null,
      hourMinutes(seconds),
      labels(group, (row) => row.team_name_snapshot),
      labels(group, (row) => row.task_identifier_snapshot),
      labels(group, (row) => members[row.member_id] ?? null),
      labels(group, (row) => row.source),
      group.some((row) => row.is_parallel),
      group.some((row) => row.is_edited),
      seconds,
      labels(group, (row) => row.tz),
      null,
      null,
      null,
      group[0].day,
    ];
  });
}

export function workTotalRow(label: string, seconds: number): Cell[] {
  return [
    null,
    null,
    label,
    null,
    null,
    hourMinutes(seconds),
    null,
    null,
    null,
    null,
    null,
    null,
    seconds,
    null,
    null,
    null,
    null,
    null,
  ];
}
