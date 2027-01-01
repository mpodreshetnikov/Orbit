import { expect, it } from "vitest";
import {
  attentionDraftOperation,
  changeDraftSelection,
  draftFieldChanges,
  draftOperationSubject,
  type DraftSelectable,
} from "./time-draft-model";

const ops = [
  { op_key: "project", depends_on: [], status: "pending" },
  { op_key: "task", depends_on: ["project"], status: "pending" },
  { op_key: "slot", depends_on: ["task"], status: "pending" },
  { op_key: "independent", depends_on: [], status: "pending" },
] satisfies DraftSelectable[];

it("selects prerequisites and drops their dependents when a prerequisite is deselected", () => {
  const selected = changeDraftSelection(ops, new Set(["independent"]), "slot", true);
  expect([...selected].sort()).toEqual(["independent", "project", "slot", "task"]);
  expect([...changeDraftSelection(ops, selected, "project", false)]).toEqual(["independent"]);
});

it("does not select a dependent when one required operation is stale", () => {
  const stale = [{ ...ops[0], status: "stale" }, ...ops.slice(1)];
  expect([...changeDraftSelection(stale, new Set(["independent"]), "slot", true)]).toEqual([
    "independent",
  ]);
});

it("distinguishes an existing null value from what the agent saw and shows only requested fields", () => {
  expect(
    draftFieldChanges({
      op_type: "task.update",
      base_snapshot: { title: "Earlier title", due_date: "2028-02-29", unused: "hidden" },
      current: { title: "New title", due_date: null, unused: "still hidden" },
      args: { patch: { due_date: "2028-03-05" } },
    }),
  ).toEqual([{ name: "due_date", before: null, earlier: "2028-02-29", after: "2028-03-05" }]);
});

it.each([
  ["cycle", [{ op_key: "loop", depends_on: ["loop"], status: "pending" }], ["loop"]],
  ["missing prerequisite", [{ op_key: "loop", depends_on: ["missing"], status: "pending" }], []],
  [
    "rejected prerequisite",
    [{ op_key: "loop", depends_on: [], status: "pending", error_code: "denied" }],
    [],
  ],
] satisfies [string, DraftSelectable[], string[]][])(
  "resolves %s without changing existing selections",
  (_label, operations, expected) => {
    const before = new Set(["independent"]);
    expect([...changeDraftSelection(operations, before, "loop", true)]).toEqual([
      "independent",
      ...expected,
    ]);
    expect([...before]).toEqual(["independent"]);
  },
);

it("merges direct and nested draft changes while preferring live values", () => {
  expect(
    draftFieldChanges({
      op_type: "task.update",
      args: { title: "direct", patch: { title: "Patch", amount: 10 }, fields: { title: "Final" } },
      current: { title: "Current", amount: 5 },
      base_snapshot: { title: "Previous", amount: 5 },
    }),
  ).toEqual([
    { name: "title", before: "Current", earlier: "Previous", after: "Final" },
    { name: "amount", before: 5, earlier: undefined, after: 10 },
  ]);
});

it.each([{ value: null }, { value: "text" }, { value: ["item"] }, { value: false }])(
  "ignores non-object draft fields in %j",
  ({ value }) => {
    expect(
      draftFieldChanges({ op_type: "task.update", args: value, current: {}, base_snapshot: {} }),
    ).toEqual([]);
    expect(
      draftFieldChanges({
        op_type: "task.update",
        args: { title: "Ready", patch: value, fields: value },
        current: value,
        base_snapshot: value,
      }),
    ).toEqual([{ name: "title", after: "Ready", before: undefined, earlier: undefined }]);
  },
);

it("shows live task identity alongside captured task details and omits invalid display fields", () => {
  expect(
    draftOperationSubject({
      current: { identifier: "T-25", plan_date: 14 },
      base_snapshot: {
        task_identifier_snapshot: "T-22",
        task_title_snapshot: "Review estimate",
        plan_date: "2026-05-01",
      },
    }),
  ).toBe("T-25 · Review estimate");
  expect(
    draftOperationSubject({
      current: [],
      base_snapshot: { task_title_snapshot: "", plan_date: "2026-05-01" },
    }),
  ).toBe("2026-05-01");
});

it("requires explicit attention for destructive changes and session reassignment", () => {
  expect(
    [
      "task.trash",
      "plan.delete",
      "interval.delete",
      "session.reassign",
      "plan.cancel",
      "task.update",
    ].filter(attentionDraftOperation),
  ).toEqual(["task.trash", "plan.delete", "interval.delete", "session.reassign"]);
});
