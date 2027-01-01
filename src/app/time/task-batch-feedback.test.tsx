import React from "react";
import { act, fireEvent, render, renderHook, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createTranslator, NextIntlClientProvider } from "next-intl";
import { describe, expect, it, vi } from "vitest";
import {
  taskBatchLimit,
  type TaskBatchAction,
  type TaskBatchResult,
  type useTimeTaskBatch,
} from "@/hooks/use-time-task-batch";
import { TimeTaskError } from "@/hooks/use-time-tasks";
import messages from "@/messages/en.json";
import {
  TaskBatchFailure,
  TaskBatchFeedback,
  type TaskBatchTarget,
  useTaskBatchFeedback,
} from "./task-batch-feedback";

const labels = createTranslator({ locale: "en", messages, namespace: "time.batch" });
const action: TaskBatchAction = { type: "priority", priority: 2 };
const targets: TaskBatchTarget[] = [
  { task_id: "one", revision: 3, identifier: "OPS-1", title: "Plan the release" },
  { task_id: "two", revision: 5, title: "Prepare the checklist" },
];
const applied: TaskBatchResult = {
  group_id: "change-group",
  results: [
    { index: 0, status: "applied" },
    { index: 1, status: "applied" },
  ],
};

function makeBatch(isPending = false, mutateAsync = vi.fn().mockResolvedValue(applied)) {
  const batch = { mutateAsync, isPending } as unknown as ReturnType<typeof useTimeTaskBatch>;
  return { batch, mutateAsync };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((settle) => {
    resolve = settle;
  });
  return { promise, resolve };
}

function renderFeedback(batch: ReturnType<typeof useTimeTaskBatch>) {
  function Example() {
    const feedback = useTaskBatchFeedback(batch);
    return (
      <>
        <button type="button" onClick={() => void feedback.apply(targets, action)}>
          Apply changes
        </button>
        <TaskBatchFailure error={feedback.error} />
        <TaskBatchFeedback feedback={feedback} busy={feedback.applying || batch.isPending} />
      </>
    );
  }
  return render(
    <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
      <Example />
    </NextIntlClientProvider>,
  );
}

describe("task batch actions", () => {
  it("accepts up to the batch limit and sends only identifiers and revisions", async () => {
    const { batch, mutateAsync } = makeBatch();
    const accepted = Array.from({ length: taskBatchLimit }, (_, index) => ({
      task_id: `task-${index}`,
      revision: 2,
      title: `Task ${index}`,
    }));
    mutateAsync.mockResolvedValue({
      group_id: "change-group",
      results: accepted.map((_, index) => ({ index, status: "applied" })),
    });
    const { result } = renderHook(() => useTaskBatchFeedback(batch));

    await act(async () => {
      expect(await result.current.apply([...accepted, targets[0]], action)).toBe(false);
    });
    expect(result.current.error).toBe("limit");
    expect(mutateAsync).not.toHaveBeenCalled();

    await act(async () => {
      expect(await result.current.apply(accepted, action)).toBe(true);
    });
    expect(result.current.error).toBeUndefined();
    expect(mutateAsync).toHaveBeenCalledExactlyOnceWith({
      items: accepted.map(({ task_id, revision }) => ({ task_id, revision })),
      action,
    });
  });

  it("ignores actions while an apply or undo is already in flight", async () => {
    const { batch, mutateAsync } = makeBatch();
    const { result } = renderHook(() => useTaskBatchFeedback(batch));
    const releasingApply = deferred<TaskBatchResult>();
    const releasingUndo = deferred<void>();
    let applying!: Promise<boolean>;
    let undoing!: Promise<void>;
    mutateAsync
      .mockReturnValueOnce(releasingApply.promise)
      .mockReturnValueOnce(releasingUndo.promise);

    act(() => {
      applying = result.current.apply(targets, action);
    });
    expect(result.current.applying).toBe(true);
    await act(async () => {
      expect(await result.current.apply(targets, action)).toBe(false);
    });
    expect(mutateAsync).toHaveBeenCalledTimes(1);

    await act(async () => {
      releasingApply.resolve(applied);
      await applying;
    });
    act(() => {
      undoing = result.current.undo();
    });
    expect(result.current.applying).toBe(true);
    await act(async () => {
      await result.current.undo();
      expect(await result.current.apply(targets, action)).toBe(false);
    });
    expect(mutateAsync).toHaveBeenCalledTimes(2);

    await act(async () => {
      releasingUndo.resolve();
      await undoing;
    });
    expect(result.current.applying).toBe(false);
    expect(result.current.undone).toBe(true);
    await act(async () => {
      await result.current.apply(targets, action);
    });
    expect(result.current.undone).toBe(false);
  });

  it("blocks undo without a live group and blocks actions while the external mutation is pending", async () => {
    const { batch, mutateAsync } = makeBatch();
    const { result, rerender } = renderHook(
      (active?: ReturnType<typeof useTimeTaskBatch>) => useTaskBatchFeedback(active),
      { initialProps: batch },
    );
    expect(result.current.undone).toBe(false);
    await act(async () => {
      await result.current.undo();
    });
    expect(mutateAsync).not.toHaveBeenCalled();
    await act(async () => {
      await result.current.apply(targets, action);
    });

    rerender(makeBatch(true, mutateAsync).batch);
    await act(async () => {
      await result.current.undo();
      expect(await result.current.apply(targets, action)).toBe(false);
    });
    rerender(undefined);
    await act(async () => {
      await result.current.undo();
      expect(await result.current.apply(targets, action)).toBe(false);
    });
    expect(mutateAsync).toHaveBeenCalledTimes(1);
  });

  it("reports a missing apply result and preserves stale undo errors for retry", async () => {
    const { batch, mutateAsync } = makeBatch();
    mutateAsync
      .mockResolvedValueOnce(undefined)
      .mockResolvedValueOnce(applied)
      .mockRejectedValueOnce(new TimeTaskError("PT409"))
      .mockResolvedValueOnce(undefined);
    const user = userEvent.setup();
    renderFeedback(batch);

    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Apply changes" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(labels("errors.failed"));
    await user.click(screen.getByRole("button", { name: "Apply changes" }));
    expect(await screen.findByRole("status")).toHaveTextContent(
      labels("report", { applied: 2, skipped: 0, failed: 0 }),
    );
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.queryByRole("list")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: labels("undo") }));
    expect(await screen.findByRole("alert")).toHaveTextContent(labels("errors.undoStale"));
    expect(screen.getByRole("button", { name: labels("undo") })).toBeEnabled();

    await user.click(screen.getByRole("button", { name: labels("undo") }));
    expect(await screen.findByRole("status")).toHaveTextContent(labels("undone"));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(mutateAsync).toHaveBeenLastCalledWith({ undo: "change-group" });
  });

  it.each([
    new TimeTaskError("42501"),
    Object.assign(new Error("Unexpected update failure"), { code: "PT409" }),
  ])("keeps Undo available after a non-stale failure", async (failure) => {
    const { batch, mutateAsync } = makeBatch();
    mutateAsync.mockResolvedValueOnce(applied).mockRejectedValueOnce(failure);
    renderFeedback(batch);

    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Apply changes" })));
    const undo = screen.getByRole("button", { name: labels("undo") });
    await act(async () => fireEvent.click(undo));

    expect(screen.getByRole("alert")).toHaveTextContent(labels("errors.undoFailed"));
    expect(screen.getByRole("status")).toHaveTextContent(
      labels("report", { applied: 2, skipped: 0, failed: 0 }),
    );
    expect(undo).toBeEnabled();
    expect(mutateAsync).toHaveBeenLastCalledWith({ undo: "change-group" });
  });
});

describe("task batch report details", () => {
  it("shows a placement warning without inventing a warning for the other update", async () => {
    const { batch, mutateAsync } = makeBatch();
    mutateAsync.mockResolvedValue({
      ...applied,
      results: [
        { index: 0, status: "applied", warning: "placement_reset" },
        { index: 1, status: "applied" },
      ],
    });
    const user = userEvent.setup();
    renderFeedback(batch);

    await user.click(screen.getByRole("button", { name: "Apply changes" }));

    const items = within(await screen.findByRole("list")).getAllByRole("listitem");
    expect(items).toHaveLength(1);
    expect(items[0]).toHaveTextContent("OPS-1 · Plan the release");
    expect(items[0]).toHaveTextContent(labels("placementReset"));
  });

  it.each([
    ["forbidden", "errors.forbidden"],
    ["subtask_completion_choice_required", "errors.family"],
    ["invalid", "errors.invalid"],
  ] as const)("shows the %s failure next to the correct task", async (code, message) => {
    const { batch, mutateAsync } = makeBatch();
    mutateAsync.mockResolvedValue({
      group_id: null,
      results: [
        { index: 0, status: "failed", code: "stale_revision" },
        { index: 1, status: "failed", code },
      ],
    });
    renderFeedback(batch);

    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Apply changes" })));

    const [release, checklist] = within(await screen.findByRole("list")).getAllByRole("listitem");
    expect(within(release).getByText("OPS-1 · Plan the release")).toBeVisible();
    expect(within(release).getByText(labels("errors.stale"))).toBeVisible();
    expect(within(checklist).getByText("Prepare the checklist", { exact: true })).toBeVisible();
    expect(within(checklist).getByText(labels(message))).toBeVisible();
    expect(screen.queryByRole("button", { name: labels("undo") })).not.toBeInTheDocument();
  });
});
