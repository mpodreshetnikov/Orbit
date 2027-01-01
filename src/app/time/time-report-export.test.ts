import { expect, it } from "vitest";
import type { WorkSlice } from "@/hooks/use-time-reports";
import { reportCsv, workRecordRows, workSummaryRows, workTotalRow } from "./time-report-export";

it("quotes multiline cells and protects user-controlled formula payloads without changing numeric durations", () => {
  expect(
    reportCsv([
      ["task", "note", "seconds"],
      ["\uFEFF =1+1", 'line 1\r\nline "2"', 125],
      ["@SUM(A1)", "-3", 0],
      ["project;part", "note, comma", 56],
    ]),
  ).toBe(
    '\uFEFF"task";"note";"seconds"\r\n"\'\uFEFF =1+1";"line 1\r\nline ""2""";"125"\r\n"\'@SUM(A1)";"\'-3";"0"\r\n"project;part";"note, comma";"56"\r\n',
  );
});

it("merges parallel time per member and day before summing a task summary", () => {
  const slot = (member_id: string, start_at: string, end_at: string): WorkSlice =>
    ({
      day: "2028-02-29",
      task_id_snapshot: "task",
      member_id,
      start_at,
      end_at,
      source: "timer",
      tz: "UTC",
      is_parallel: true,
      is_edited: false,
    }) as WorkSlice;
  const [summary] = workSummaryRows(
    [
      slot("one", "2028-02-29T09:00:00Z", "2028-02-29T10:00:00Z"),
      slot("one", "2028-02-29T09:30:00Z", "2028-02-29T10:30:00Z"),
      slot("two", "2028-02-29T09:00:00Z", "2028-02-29T10:00:00Z"),
    ],
    { one: "Ana", two: "Ben" },
  );
  expect(summary[12]).toBe(9000);
  expect(summary[8]).toBe("Ana, Ben");
});

it("quotes formula-like text with leading control or fullwidth characters while keeping numbers numeric", () => {
  expect(
    reportCsv([
      ["＋tag", "\u200B-tag", "\tHeading", "\rLine", "\nLine", "+hello", -2, null, undefined, true],
    ]),
  ).toBe(
    '\uFEFF"\'＋tag";"\'\u200B-tag";"\'\tHeading";"\'\rLine";"\'\nLine";"\'+hello";"-2";"";"";"true"\r\n',
  );
});

const baseRow = {
  day: "2028-02-29",
  tz: "America/New_York",
  task_id_snapshot: null,
  task_identifier_snapshot: "A-7",
  task_title_snapshot: null,
  title: "Work log",
  team_name_snapshot: "Home",
  project_name_snapshot: "Garden",
  direction_name_snapshot: "Spring",
  start_at: "2028-02-29T14:00:00Z",
  end_at: "2028-02-29T15:00:00Z",
  duration_seconds: 3600,
  interval_id: "one",
  session_id: "session",
  member_id: "ana",
  source: "manual",
  note: "Before lunch",
  is_parallel: false,
  is_edited: true,
} as WorkSlice;

it("exports row identifiers, flags and local clocks and leaves invalid timestamps recognizable", () => {
  const [record, invalid] = workRecordRows(
    [baseRow, { ...baseRow, start_at: "unparseable", member_id: "unknown" }],
    { ana: "Ana" },
  );
  expect(record).toEqual([
    "Garden",
    "Spring",
    "Work log",
    "2028-02-29 09:00:00",
    "2028-02-29 10:00:00",
    "1:00",
    "Home",
    "A-7",
    "Ana",
    "manual",
    false,
    true,
    3600,
    "America/New_York",
    "Before lunch",
    "one",
    "session",
    "2028-02-29",
  ]);
  expect(invalid[3]).toBe("unparseable");
  expect(invalid[8]).toBe("");
  expect(workTotalRow("Worked", 3661)).toEqual([
    null,
    null,
    "Worked",
    null,
    null,
    "1:01",
    null,
    null,
    null,
    null,
    null,
    null,
    3661,
    null,
    null,
    null,
    null,
    null,
  ]);
});

it("groups task aliases by day and sums clipped overlap per member without repeating labels", () => {
  const worker = { ...baseRow, task_title_snapshot: "Snapshot", source: "timer" as const };
  const [group, later, unassigned] = workSummaryRows(
    [
      { ...worker, member_id: "ben", end_at: "2028-02-29T14:30:00Z", is_parallel: true },
      { ...worker, start_at: "2028-02-29T14:20:00Z", end_at: "2028-02-29T14:40:00Z" },
      baseRow,
      {
        ...baseRow,
        start_at: "2028-02-29T14:35:00Z",
        end_at: "2028-02-29T15:30:00Z",
        direction_name_snapshot: null,
      },
      {
        ...baseRow,
        day: "2028-03-01",
        start_at: "2028-03-01T14:00:00Z",
        end_at: "2028-03-01T15:00:00Z",
      },
      {
        ...baseRow,
        task_identifier_snapshot: null,
        title: "Unassigned review",
        member_id: "unknown",
      },
    ],
    { ana: "Ana", ben: "Ben" },
  );
  expect(group).toEqual([
    "Garden",
    "Spring",
    "Snapshot, Work log",
    null,
    null,
    "2:00",
    "Home",
    "A-7",
    "Ben, Ana",
    "timer, manual",
    true,
    true,
    7200,
    "America/New_York",
    null,
    null,
    null,
    "2028-02-29",
  ]);
  expect(later[17]).toBe("2028-03-01");
  expect(later[12]).toBe(3600);
  expect(unassigned[2]).toBe("Unassigned review");
  expect(unassigned[8]).toBe("");
});

it("marks a daily task summary as edited when only the later interval was corrected", () => {
  const first = { ...baseRow, is_edited: false };
  const later = {
    ...baseRow,
    interval_id: "two",
    start_at: "2028-02-29T15:00:00Z",
    end_at: "2028-02-29T16:00:00Z",
  };
  const members = { ana: "Ana" };
  expect(workSummaryRows([first], members)[0][11]).toBe(false);
  expect(workSummaryRows([first, later], members)[0][11]).toBe(true);
});
