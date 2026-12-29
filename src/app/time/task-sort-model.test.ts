import { describe, expect, it } from "vitest";
import { orderTaskDrop, taskDropZone } from "./task-sort-model";

const row = (id: string, sort_order: number, patch = {}) => ({
  id,
  revision: 2,
  sort_order,
  team_id: "team",
  project_id: "project",
  direction_id: null,
  parent_task_id: null,
  archived_at: null,
  ...patch,
});
const a = row("a", 0);
const b = row("b", 20);
const hidden = row("hidden", 10);

describe("task drop", () => {
  it("reorders a parent as a block among siblings and retains unshown siblings", () => {
    const result = orderTaskDrop(
      [
        row("child", 0, { parent_task_id: a.id }),
        b,
        hidden,
        a,
        row("other", 0, { direction_id: "direction" }),
      ],
      b,
      a,
      "before",
    );
    expect(result).toEqual({
      items: [
        { task_id: "b", revision: 2 },
        { task_id: "a", revision: 2 },
        { task_id: "hidden", revision: 2 },
      ],
      action: {
        type: "reorder",
        team_id: "team",
        project_id: "project",
        direction_id: null,
        parent_task_id: null,
      },
    });
  });

  it("rejects cross-context and already positioned reorder drops", () => {
    const other = row("other", 10, { project_id: null });
    expect(orderTaskDrop([a, b], a, b, "before")).toBeUndefined();
    expect(orderTaskDrop([a, b, other], a, other, "after")).toBeUndefined();
  });

  it("uses the middle as a child drop only for eligible parents", () => {
    expect(taskDropZone(45, 10, 70, true)).toBe("inside");
    expect(taskDropZone(45, 10, 70, false)).toBe("after");
    expect(taskDropZone(80, 10, 70, true)).toBe("after");
  });
});

it("submits every sibling if a reordered slot has a tied order", () => {
  const ties = [row("aa", 0), row("b", 20), row("hidden", 30, { archived_at: "2027-01-01" }), a];
  const result = orderTaskDrop(ties, b, a, "before");
  expect(result?.items.map((item) => item.task_id)).toEqual(["b", "a", "aa", "hidden"]);
});

it("moves down through occupied order slots without submitting unaffected siblings", () => {
  const last = row("last", 40);
  expect(
    orderTaskDrop([b, a, last, hidden], a, b, "after")?.items.map((item) => item.task_id),
  ).toEqual(["hidden", "b", "a"]);
});

it("rejects a missing source or target, and a drop on itself", () => {
  expect(orderTaskDrop([b, hidden, row("last", 30)], a, b, "after")).toBeUndefined();
  expect(orderTaskDrop([a, hidden], a, b, "after")).toBeUndefined();
  expect(orderTaskDrop([a, b], a, a, "after")).toBeUndefined();
});

it("does not reorder tasks across otherwise identical scopes in different teams", () => {
  const other = row("other", 15, { team_id: "other-team" });
  expect(orderTaskDrop([a, b, other], b, other, "before")).toBeUndefined();
  expect(orderTaskDrop([a, b, other], b, a, "before")?.items.map((item) => item.task_id)).toEqual([
    "b",
    "a",
  ]);
});

it("assigns the insertion and nesting boundaries as separate drop targets", () => {
  expect([29, 30, 70, 71].map((y) => taskDropZone(y, 0, 100, true))).toEqual([
    "before",
    "inside",
    "inside",
    "after",
  ]);
  expect([49, 50].map((y) => taskDropZone(y, 0, 100, false))).toEqual(["before", "after"]);
});
