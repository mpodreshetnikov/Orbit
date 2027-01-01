import { describe, expect, it } from "vitest";
import { changeTaskSelection, taskBatchItems } from "./task-batch-model";

describe("task batch selection", () => {
  it("adds a reverse Shift-click range in display order, skipping unavailable rows", () => {
    const visible = ["red", "green", "blue", "yellow", "violet"];
    const selection = changeTaskSelection(new Set(["red"]), visible, "yellow");
    const extended = changeTaskSelection(selection, visible, "green", "yellow");
    expect(
      taskBatchItems(
        visible.map((id) => ({ id, revision: 4 })),
        extended,
      ),
    ).toEqual([
      { task_id: "red", revision: 4 },
      { task_id: "green", revision: 4 },
      { task_id: "blue", revision: 4 },
      { task_id: "yellow", revision: 4 },
    ]);
  });

  it("clears a range using a checked endpoint and drops tasks no longer visible", () => {
    const selection = changeTaskSelection(
      new Set(["red", "green", "blue", "hidden"]),
      ["red", "green", "blue"],
      "green",
      "blue",
    );
    expect([...selection]).toEqual(["red"]);
  });

  it("toggles only the clicked row when the Shift-click anchor is no longer visible", () => {
    expect([...changeTaskSelection(new Set(), ["red", "green"], "green", "hidden")]).toEqual([
      "green",
    ]);
  });

  it("adds only the clicked middle row on an ordinary click", () => {
    const visible = ["red", "green", "blue"];
    expect([...changeTaskSelection(new Set(["red"]), visible, "green")]).toEqual(["red", "green"]);
  });
});

it("keeps a visible selection when a stale event points at a hidden row", () => {
  const visible = ["red", "green", "blue"];
  expect([...changeTaskSelection(new Set(["green"]), visible, "hidden", "blue")]).toEqual([
    "green",
  ]);
});

it("includes the first displayed row when it is a range endpoint", () => {
  const visible = ["red", "green", "blue"];
  expect([...changeTaskSelection(new Set(["red"]), visible, "blue", "red")]).toEqual(visible);
  expect([...changeTaskSelection(new Set(["blue"]), visible, "red", "blue")]).toEqual([
    "blue",
    "red",
    "green",
  ]);
});
