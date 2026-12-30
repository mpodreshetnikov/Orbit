import { expect, it } from "vitest";
import { changeDraftSelection, draftFieldChanges, type DraftSelectable } from "./time-draft-model";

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
