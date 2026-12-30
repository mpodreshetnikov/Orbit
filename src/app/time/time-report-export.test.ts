import { expect, it } from "vitest";
import type { WorkSlice } from "@/hooks/use-time-reports";
import { reportCsv, workSummaryRows } from "./time-report-export";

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
