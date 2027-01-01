import React, { useState } from "react";
import { act, fireEvent, render, renderHook, screen } from "@testing-library/react";
import { createTranslator, NextIntlClientProvider } from "next-intl";
import { describe, expect, it, vi } from "vitest";
import { taskBatchLimit } from "@/hooks/use-time-task-batch";
import type { TimeTask } from "@/hooks/use-time-tasks";
import messages from "@/messages/en.json";
import { TaskBatchBar, TaskSelectionBox, useTaskListSelection } from "./task-list-batch";

const labels = createTranslator({ locale: "en", messages, namespace: "time.batch" });
const visible = Array.from(
  { length: taskBatchLimit + 1 },
  (_, index): TimeTask => ({
    id: `task-${index}`,
    number: index + 1,
    title: `Task ${index + 1}`,
    team_id: "team",
    state_id: "open",
    project_id: null,
    direction_id: null,
    parent_task_id: null,
    assignee_member_id: null,
    creator_member_id: "creator",
    delegate_member_id: null,
    priority: 2,
    estimate: null,
    due_date: null,
    revision: index + 1,
    sort_order: index,
    archived_at: null,
    completed_at: null,
    canceled_at: null,
    created_at: "2028-04-01T10:00:00Z",
    updated_at: "2028-04-01T10:00:00Z",
  }),
);

describe("task list selection", () => {
  it("accepts exactly the batch limit, keeps original revisions, and resets the range anchor", () => {
    const { result } = renderHook(useTaskListSelection);
    expect(result.current.phoneMode).toBe(false);

    act(() => {
      expect(result.current.toggle(visible[0].id, false, visible)).toBe(true);
    });
    act(() => {
      expect(result.current.toggle(visible[taskBatchLimit - 1].id, true, visible)).toBe(true);
    });
    expect(result.current.picked.size).toBe(taskBatchLimit);

    act(() => {
      expect(result.current.toggle(visible[taskBatchLimit].id, true, visible)).toBe(false);
    });
    expect(result.current.picked.size).toBe(taskBatchLimit);
    const refreshed = visible.map((task) => ({ ...task, revision: task.revision + 10 }));
    expect(result.current.items(refreshed)[0]).toEqual({ task_id: visible[0].id, revision: 1 });

    act(() => result.current.clear());
    expect(result.current.items(visible)).toEqual([]);
    act(() => {
      result.current.toggle(visible[taskBatchLimit].id, true, visible);
    });
    expect(result.current.items(visible)).toEqual([
      { task_id: visible[taskBatchLimit].id, revision: taskBatchLimit + 1 },
    ]);
  });

  it("carries an existing selection into phone mode and clears it when phone mode ends", () => {
    const { result } = renderHook(useTaskListSelection);
    const tasks = visible.slice(0, 3);
    act(() => result.current.toggle(tasks[0].id, false, tasks));

    act(() => result.current.togglePhone());
    expect(result.current.phoneMode).toBe(true);
    expect(result.current.items(tasks)).toEqual([{ task_id: tasks[0].id, revision: 1 }]);

    act(() => result.current.toggle(tasks[2].id, true, tasks));
    expect(result.current.items(tasks)).toEqual([
      { task_id: tasks[0].id, revision: 1 },
      { task_id: tasks[1].id, revision: 2 },
      { task_id: tasks[2].id, revision: 3 },
    ]);
    act(() => result.current.togglePhone());
    expect(result.current.phoneMode).toBe(false);
    expect(result.current.items(tasks)).toEqual([]);
  });
});

function phoneToolbar(attachGoal?: () => void) {
  function Example() {
    const selection = useTaskListSelection();
    const [sorting, setSorting] = useState(false);
    return (
      <>
        <TaskBatchBar
          count={selection.picked.size}
          busy={false}
          selection={selection}
          sorting={sorting}
          canSort
          toggleSelecting={selection.togglePhone}
          toggleSorting={() => setSorting((value) => !value)}
          edit={() => undefined}
          attachGoal={attachGoal}
        />
        <TaskSelectionBox
          title={visible[0].title}
          checked={selection.picked.has(visible[0].id)}
          phoneMode={selection.phoneMode}
          disabled={sorting}
          toggle={(shift) => void selection.toggle(visible[0].id, shift, visible)}
        />
      </>
    );
  }
  return render(
    <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
      <Example />
    </NextIntlClientProvider>,
  );
}

describe("task list selection controls", () => {
  it("shows a picked task and clears it when mobile selection ends", () => {
    const attachGoal = vi.fn();
    phoneToolbar(attachGoal);
    const selecting = screen.getByRole("button", { name: labels("selectTasks") });
    expect(selecting).toHaveAttribute("aria-pressed", "false");
    expect(selecting.parentElement).toHaveClass("sm:hidden");
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    expect(screen.queryByText(labels("sortingHint"))).not.toBeInTheDocument();

    fireEvent.click(selecting);
    const done = screen.getByRole("button", { name: labels("doneSelecting") });
    expect(done).toHaveAttribute("aria-pressed", "true");
    const box = screen.getByRole("checkbox", {
      name: labels("selectTask", { title: visible[0].title }),
    });
    expect(box).not.toBeChecked();
    expect(box.parentElement?.querySelector("svg")).not.toBeInTheDocument();

    fireEvent.click(box);
    expect(box).toBeChecked();
    expect(box.parentElement?.querySelector("svg")).toBeInTheDocument();
    expect(done.parentElement).not.toHaveClass("sm:hidden");
    expect(screen.getByRole("status")).toHaveTextContent(labels("selected", { count: 1 }));
    fireEvent.click(screen.getByRole("button", { name: messages.time.taskWeek.attachGoal }));
    expect(attachGoal).toHaveBeenCalledTimes(1);

    fireEvent.click(done);
    expect(screen.getByRole("button", { name: labels("selectTasks") })).toHaveAttribute(
      "aria-pressed",
      "false",
    );
    expect(box).not.toBeChecked();
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  it("switches the mobile toolbar to sorting feedback while selection is open", () => {
    phoneToolbar();
    fireEvent.click(screen.getByRole("button", { name: labels("selectTasks") }));
    fireEvent.click(
      screen.getByRole("checkbox", { name: labels("selectTask", { title: visible[0].title }) }),
    );
    expect(screen.queryByRole("button", { name: messages.time.taskWeek.attachGoal })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: labels("sorting") }));

    expect(screen.getByRole("button", { name: labels("selectTasks") })).toHaveAttribute(
      "aria-pressed",
      "false",
    );
    expect(screen.getByRole("button", { name: labels("doneSorting") })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(screen.getByText(labels("sortingHint"))).toBeVisible();

    fireEvent.click(screen.getByRole("button", { name: labels("doneSorting") }));
    expect(screen.getByRole("button", { name: labels("doneSelecting") })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(screen.queryByText(labels("sortingHint"))).not.toBeInTheDocument();
  });
});
