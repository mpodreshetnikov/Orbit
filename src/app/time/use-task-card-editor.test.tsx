import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TimeTaskAction, TimeTaskDetail } from "@/hooks/use-time-tasks";
import { useTaskCardEditor } from "./use-task-card-editor";

const detail: TimeTaskDetail = {
  id: "task-1",
  title: "Plan garden",
  description: null,
  revision: 7,
  state_id: "todo",
  priority: 2,
  estimate: null,
  due_date: null,
  assignee_member_id: null,
};
const placement = {
  team_id: "home",
  project_id: "garden",
  direction_id: "plan",
  delegate_member_id: "",
};

function setup() {
  const save = vi.fn<(action: TimeTaskAction) => Promise<boolean>>().mockResolvedValue(true);
  const props: Parameters<typeof useTaskCardEditor>[0] = {
    detail,
    placement,
    latestRevision: detail.revision,
    save,
    resetError: vi.fn(),
    canSave: true,
    canFlush: true,
  };
  return { ...renderHook(useTaskCardEditor, { initialProps: props }), props, save };
}

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe("task card editor", () => {
  it("debounces description changes, skips a reverted draft and advances the baseline after save", async () => {
    const { result, save } = setup();
    act(() => result.current.start());
    act(() => result.current.changeField("description", "First draft"));
    act(() => result.current.changeField("description", ""));
    await act(async () => vi.advanceTimersByTimeAsync(700));
    expect(save).not.toHaveBeenCalled();
    expect(result.current.dirtyDescription).toBe(false);

    act(() => result.current.changeField("description", "Second draft"));
    await act(async () => vi.advanceTimersByTimeAsync(500));
    act(() => result.current.changeField("description", "Ready draft"));
    await act(async () => vi.advanceTimersByTimeAsync(699));
    expect(save).not.toHaveBeenCalled();
    await act(async () => vi.advanceTimersByTimeAsync(1));

    expect(save).toHaveBeenCalledExactlyOnceWith({
      type: "update",
      id: detail.id,
      revision: 7,
      patch: { description: "Ready draft" },
    });
    expect(result.current.editor?.baseline).toMatchObject({
      revision: 8,
      description: "Ready draft",
    });
    expect(result.current.dirtyDescription).toBe(false);
  });

  it("pauses autosave on a rejected write until the description itself changes", async () => {
    const { result, save } = setup();
    save.mockResolvedValueOnce(false);
    act(() => result.current.start());
    act(() => result.current.changeField("description", "Rejected draft"));
    await act(async () => vi.advanceTimersByTimeAsync(700));
    expect(result.current.editor?.paused).toBe(true);
    expect(result.current.editor?.baseline.revision).toBe(7);

    act(() => result.current.changeField("title", "Renamed task"));
    await act(async () => vi.advanceTimersByTimeAsync(1400));
    expect(save).toHaveBeenCalledTimes(1);

    act(() => result.current.changeField("description", "Revised draft"));
    await act(async () => vi.advanceTimersByTimeAsync(700));
    expect(save).toHaveBeenLastCalledWith({
      type: "update",
      id: detail.id,
      revision: 7,
      patch: { description: "Revised draft" },
    });
  });

  it("flushes the newest draft after an active write, against the new revision", async () => {
    const { result, save } = setup();
    let finish!: (saved: boolean) => void;
    save.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    act(() => result.current.start());
    act(() => result.current.changeField("description", "Original edit"));
    await act(async () => vi.advanceTimersByTimeAsync(700));
    expect(result.current.saving).toBe("description");
    act(() => result.current.changeField("description", "Latest edit"));
    act(() => result.current.cancel());
    expect(result.current.editor?.fields.description).toBe("Latest edit");
    act(() => result.current.flush());
    expect(save).toHaveBeenCalledTimes(1);

    await act(async () => finish(true));

    expect(save.mock.calls.flat()).toEqual([
      { type: "update", id: detail.id, revision: 7, patch: { description: "Original edit" } },
      { type: "update", id: detail.id, revision: 8, patch: { description: "Latest edit" } },
    ]);
  });

  it("keeps local edits during rebase and adopts untouched remote placement fields", async () => {
    const { result, rerender, props, save } = setup();
    act(() => result.current.start());
    act(() => result.current.changeField("title", "My updated title"));
    act(() => result.current.changePlacement({ project_id: "my-project" }));
    const remote = { ...detail, revision: 8, title: "Remote title", description: "Remote notes" };
    rerender({
      ...props,
      detail: remote,
      latestRevision: 8,
      placement: {
        ...placement,
        team_id: "work",
        direction_id: "remote-direction",
        delegate_member_id: "agent",
      },
    });
    expect(result.current.stale).toBe(true);
    await act(async () => {
      expect(await result.current.submit()).toBe(false);
    });
    expect(save).not.toHaveBeenCalled();

    act(() => result.current.rebase());
    expect(result.current.editor?.placement).toEqual({
      team_id: "work",
      project_id: "my-project",
      direction_id: "remote-direction",
      delegate_member_id: "agent",
    });
    expect(result.current.editor?.fields).toMatchObject({
      title: "My updated title",
      description: "Remote notes",
    });
    await act(async () => {
      expect(await result.current.submit()).toBe(true);
    });
    expect(save).toHaveBeenCalledExactlyOnceWith({
      type: "update",
      id: detail.id,
      revision: 8,
      patch: { title: "My updated title", project_id: "my-project" },
    });
  });

  it("does not submit a blank title or flush a draft after losing write access", async () => {
    const { result, rerender, props, save } = setup();
    act(() => result.current.start());
    act(() => result.current.changeField("title", "   "));
    await act(async () => {
      expect(await result.current.submit()).toBe(false);
    });
    act(() => result.current.changeField("description", "Local draft"));
    rerender({ ...props, canSave: false, canFlush: false });
    act(() => result.current.flush());
    await act(async () => vi.advanceTimersByTimeAsync(1400));

    expect(save).not.toHaveBeenCalled();
    expect(result.current.editor?.fields.description).toBe("Local draft");
  });
});
