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

function setup(overrides: Partial<Parameters<typeof useTaskCardEditor>[0]> = {}) {
  const save = vi.fn<(action: TimeTaskAction) => Promise<boolean>>().mockResolvedValue(true);
  const props: Parameters<typeof useTaskCardEditor>[0] = {
    detail,
    placement,
    latestRevision: detail.revision,
    save,
    resetError: vi.fn(),
    canSave: true,
    canFlush: true,
    descriptionDrafts: new Map(),
    ...overrides,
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
    expect(result.current.editor?.paused).toBe(false);
    act(() => result.current.changeField("description", "First draft"));
    act(() => result.current.changeField("description", ""));
    await act(async () => vi.advanceTimersByTimeAsync(700));
    expect(save).not.toHaveBeenCalled();
    expect(result.current.dirtyDescription).toBe(false);
    expect(result.current.hasRetainedDraft).toBe(false);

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
    expect(result.current.editor?.paused).toBe(true);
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

describe("retained task descriptions", () => {
  const submitted = (revision: number, description: string | null) => ({
    type: "update",
    id: detail.id,
    revision,
    patch: { description },
  });
  const flushTimers = () =>
    act(async () => {
      await vi.advanceTimersByTimeAsync(750);
    });

  it("holds a rejected edit across a remount until its owner chooses to retry", async () => {
    const first = setup();
    const drafts = first.props.descriptionDrafts!;
    first.save.mockResolvedValueOnce(false);
    act(() => first.result.current.start());
    act(() => first.result.current.changeField("description", "Local budget"));
    await flushTimers();
    expect(drafts.get(detail.id)).toMatchObject({
      paused: true,
      revision: 7,
      description: "",
      value: "Local budget",
    });
    const oldOwner = drafts.get(detail.id)?.owner;
    first.unmount();
    const next = setup({ descriptionDrafts: drafts });
    act(() => next.result.current.start());
    expect(drafts.get(detail.id)?.owner).not.toBe(oldOwner);
    expect(next.result.current.editor?.paused).toBe(true);
    expect(next.result.current.editor?.fields.description).toBe("Local budget");
    act(() => next.result.current.flush());
    await flushTimers();
    expect(next.save).not.toHaveBeenCalled();
    await act(async () => {
      expect(await next.result.current.submit()).toBe(true);
    });
    expect(next.save).toHaveBeenCalledExactlyOnceWith(submitted(7, "Local budget"));
    expect(next.result.current.editor).toBeUndefined();
    expect(drafts.size).toBe(0);
  });

  it("restores manual edits on rebase and pauses them until the user accepts the new baseline", async () => {
    const { result, rerender, props, save } = setup();
    act(() => result.current.rebase());
    expect(result.current.editor).toBeUndefined();
    act(() => result.current.start());
    act(() => result.current.changeField("description", "Keep mine"));
    act(() =>
      result.current.changePlacement({
        team_id: "other",
        direction_id: "",
        delegate_member_id: "new",
      }),
    );
    rerender({ ...props, latestRevision: 8 });
    act(() => result.current.rebase());
    act(() => result.current.flush());
    await flushTimers();
    expect(result.current.stale).toBe(true);
    expect(result.current.editor?.paused).toBe(false);
    expect(save).not.toHaveBeenCalled();

    const latest = { ...detail, revision: 8, description: "Updated remotely" };
    const elsewhere = {
      team_id: "their-team",
      project_id: "new-project",
      direction_id: "new-direction",
      delegate_member_id: "peer",
    };
    rerender({ ...props, latestRevision: 8, detail: latest, placement: elsewhere });
    act(() => result.current.rebase());
    expect(result.current.editor).toMatchObject({
      baseline: latest,
      baselinePlacement: elsewhere,
      paused: true,
      placement: {
        team_id: "other",
        project_id: "new-project",
        direction_id: "",
        delegate_member_id: "new",
      },
      fields: { description: "Keep mine" },
    });
    expect(props.descriptionDrafts?.get(detail.id)).toMatchObject({
      revision: 8,
      description: "Updated remotely",
      value: "Keep mine",
      paused: true,
    });
    act(() => result.current.flush());
    await flushTimers();
    expect(save).not.toHaveBeenCalled();
    await act(async () => {
      expect(await result.current.submit()).toBe(true);
    });
    expect(save).toHaveBeenCalledExactlyOnceWith({
      type: "update",
      id: detail.id,
      revision: 8,
      patch: {
        description: "Keep mine",
        team_id: "other",
        direction_id: null,
        delegate_member_id: "new",
      },
    });
    expect(result.current.stale).toBe(false);
  });

  it.each([
    { canSave: true, canFlush: false },
    { canSave: false, canFlush: true },
  ])(
    "prevents a draft flush when only one write condition is met ($canSave, $canFlush)",
    async ({ canSave, canFlush }) => {
      const { result, save } = setup({ canSave, canFlush });
      act(() => result.current.start());
      act(() => result.current.changeField("description", "Draft"));
      await act(async () => result.current.flush());
      expect(result.current.hasRetainedDraft).toBe(true);
      expect(save).not.toHaveBeenCalled();
      if (!canSave) {
        await act(async () => {
          expect(await result.current.submit()).toBe(false);
        });
        expect(result.current.editor?.fields.description).toBe("Draft");
        await flushTimers();
        expect(save).not.toHaveBeenCalled();
      }
      act(() => result.current.cancel());
      expect(result.current.editor).toBeUndefined();
      expect(result.current.hasRetainedDraft).toBe(false);
    },
  );

  it("retains a newer edit when a clear finishes and sends null only for an empty value", async () => {
    const { result, save, props } = setup({ detail: { ...detail, description: "Original" } });
    const pending = Promise.withResolvers<boolean>();
    save.mockReturnValueOnce(pending.promise);
    act(() => result.current.start());
    act(() => result.current.changeField("description", ""));
    expect(result.current.dirtyDescription).toBe(true);
    act(() => result.current.flush());
    expect(save).toHaveBeenCalledExactlyOnceWith(submitted(7, null));
    act(() => result.current.changeField("description", "Original"));
    act(() => result.current.rebase());
    await act(async () => {
      expect(await result.current.submit()).toBe(false);
    });
    expect(result.current.saving).toBe("description");
    expect(result.current.editor?.paused).toBe(false);
    expect(props.descriptionDrafts?.get(detail.id)).toMatchObject({
      value: "Original",
      revision: 7,
    });
    await act(async () => pending.resolve(true));
    expect(props.descriptionDrafts?.get(detail.id)).toMatchObject({
      description: "",
      value: "Original",
      revision: 8,
    });
    await flushTimers();
    expect(save.mock.calls.flat()).toEqual([submitted(7, null), submitted(8, "Original")]);
    expect(result.current.hasRetainedDraft).toBe(false);
    expect(result.current.dirtyDescription).toBe(false);
  });

  it("does not erase a replacement editor's draft when a previous save resolves", async () => {
    const { result, save, props, unmount } = setup();
    const pending = Promise.withResolvers<boolean>();
    save.mockReturnValueOnce(pending.promise);
    act(() => result.current.start());
    act(() => result.current.changeField("description", "Initial"));
    act(() => result.current.flush());
    unmount();
    const next = setup({ descriptionDrafts: props.descriptionDrafts });
    act(() => next.result.current.start());
    act(() => next.result.current.changeField("description", "Uncommitted"));
    const draft = props.descriptionDrafts?.get(detail.id);
    await act(async () => pending.resolve(true));
    expect(props.descriptionDrafts?.get(detail.id)).toEqual(draft);
    expect(draft).toMatchObject({ value: "Uncommitted", revision: 7 });
    expect(next.result.current.editor?.fields.description).toBe("Uncommitted");
    act(() => next.result.current.cancel());
    expect(props.descriptionDrafts?.size).toBe(0);
  });

  it("keeps a replacement description when a previous manual save finishes", async () => {
    const first = setup();
    const pending = Promise.withResolvers<boolean>();
    first.save.mockReturnValueOnce(pending.promise);
    act(() => first.result.current.start());
    act(() => first.result.current.changeField("description", "First visit"));
    act(() => first.result.current.changeField("title", "Moved the appointment"));
    let submitted!: Promise<boolean>;
    act(() => {
      submitted = first.result.current.submit();
    });
    expect(first.result.current.saving).toBe("fields");
    first.unmount();

    const second = setup({ descriptionDrafts: first.props.descriptionDrafts });
    act(() => second.result.current.start());
    act(() => second.result.current.changeField("description", "Larger beds fit here"));
    await act(async () => {
      pending.resolve(true);
      expect(await submitted).toBe(true);
    });

    expect(second.result.current.hasRetainedDraft).toBe(true);
    expect(second.result.current.editor?.fields.description).toBe("Larger beds fit here");
    expect(first.props.descriptionDrafts?.get(detail.id)).toMatchObject({
      revision: 7,
      value: "Larger beds fit here",
    });
  });

  it.each(["", "Revised notes"])(
    "leaves a replacement description intact when the earlier request saves only the title (%j)",
    async (description) => {
      const current = { ...detail, description: "Original notes" };
      const first = setup({ detail: current });
      const pending = Promise.withResolvers<boolean>();
      first.save.mockReturnValueOnce(pending.promise);
      act(() => first.result.current.start());
      act(() => first.result.current.changeField("title", "Updated task title"));
      let saved!: Promise<boolean>;
      act(() => {
        saved = first.result.current.submit();
      });
      expect(first.save).toHaveBeenCalledExactlyOnceWith({
        type: "update",
        id: detail.id,
        revision: 7,
        patch: { title: "Updated task title" },
      });

      act(() => first.result.current.changeField("description", description));
      const next = setup({ detail: current, descriptionDrafts: first.props.descriptionDrafts });
      const reopen = pending.promise.then(() => next.result.current.start());
      await act(async () => {
        pending.resolve(true);
        await reopen;
        expect(await saved).toBe(true);
      });

      expect(next.result.current.editor?.fields.description).toBe(description);
      expect(next.result.current.editor?.baseline).toMatchObject({
        revision: 7,
        description: "Original notes",
      });
      expect(next.result.current.hasRetainedDraft).toBe(true);
    },
  );

  it.each([true, false])(
    "leaves a newer recovered revision intact when an older description write settles (%s)",
    async (success) => {
      const { result, save, props, rerender } = setup();
      const pending = Promise.withResolvers<boolean>();
      const drafts = props.descriptionDrafts!;
      save.mockReturnValueOnce(pending.promise);
      act(() => result.current.start());
      act(() => result.current.changeField("description", "Older draft"));
      act(() => result.current.flush());
      expect(save).toHaveBeenCalledExactlyOnceWith(submitted(7, "Older draft"));

      const latest = { ...detail, revision: 9, description: "Latest server text" };
      drafts.set(detail.id, {
        ...drafts.get(detail.id)!,
        revision: latest.revision,
        description: latest.description,
        value: "Recovered draft",
      });
      rerender({ ...props, detail: latest, latestRevision: latest.revision });
      act(() => result.current.start());
      if (!success) act(() => result.current.flush());

      await act(async () => pending.resolve(success));

      expect(save).toHaveBeenCalledTimes(1);
      expect(result.current.editor).toMatchObject({
        baseline: { revision: 9, description: "Latest server text" },
        fields: { description: "Recovered draft" },
        paused: false,
      });
      expect(drafts.get(detail.id)).toMatchObject({
        revision: 9,
        description: "Latest server text",
        value: "Recovered draft",
        paused: false,
      });
      await act(async () => result.current.flush());
      expect(save).toHaveBeenLastCalledWith(submitted(9, "Recovered draft"));
    },
  );

  it("discards a clean retained draft without writing and can flush a later recovered draft outside edit mode", async () => {
    const { result, save, props } = setup();
    const drafts = props.descriptionDrafts!;
    act(() => result.current.start());
    act(() => result.current.changeField("description", "Recovered draft"));
    const recovered = drafts.get(detail.id)!;
    act(() => result.current.changeField("description", recovered.description));
    drafts.set(detail.id, { ...recovered, value: recovered.description });

    await act(async () => result.current.flush());
    expect(save).not.toHaveBeenCalled();
    await act(async () => {
      expect(await result.current.submit()).toBe(true);
    });
    expect(drafts.has(detail.id)).toBe(false);
    expect(result.current.editor).toBeUndefined();
    expect(save).not.toHaveBeenCalled();

    drafts.set(detail.id, recovered);
    await act(async () => result.current.flush());
    expect(save).toHaveBeenCalledExactlyOnceWith(submitted(7, "Recovered draft"));
    expect(drafts.has(detail.id)).toBe(false);
    expect(result.current.editor).toBeUndefined();
  });

  it.each([false, true])(
    "allows only the editor owning the draft to autosave (discarded: %s)",
    async (discarded) => {
      const first = setup();
      act(() => first.result.current.start());
      act(() => first.result.current.changeField("description", "Prepare seed packets"));
      const second = setup({ descriptionDrafts: first.props.descriptionDrafts });
      act(() => second.result.current.start());
      if (discarded) act(() => second.result.current.cancel());

      await flushTimers();

      expect(first.save).not.toHaveBeenCalled();
      if (discarded) {
        expect(second.save).not.toHaveBeenCalled();
        expect(second.result.current.editor).toBeUndefined();
      } else {
        expect(second.save).toHaveBeenCalledExactlyOnceWith(submitted(7, "Prepare seed packets"));
        expect(second.result.current.editor?.baseline.revision).toBe(8);
      }
      expect(first.props.descriptionDrafts?.size).toBe(0);
    },
  );

  it("uses the current save callback when a pending draft is flushed after the callback changes", async () => {
    const { result, rerender, props, save } = setup();
    const currentSave = vi.fn<typeof save>().mockResolvedValue(true);
    act(() => result.current.start());
    act(() => result.current.changeField("description", "Current workspace draft"));
    rerender({ ...props, save: currentSave });
    await act(async () => result.current.flush());

    expect(save).not.toHaveBeenCalled();
    expect(currentSave).toHaveBeenCalledExactlyOnceWith(submitted(7, "Current workspace draft"));
    expect(result.current.dirtyDescription).toBe(false);
  });

  it("submits a trimmed title once and keeps the editor paused after a rejected manual save", async () => {
    const { result, save } = setup();
    await act(async () => {
      expect(await result.current.submit()).toBe(false);
    });
    act(() => result.current.start());
    act(() => result.current.changeField("title", "  Approved  "));
    save.mockResolvedValueOnce(false);
    await act(async () => {
      expect(await result.current.submit()).toBe(false);
    });
    expect(result.current.editor).toMatchObject({
      paused: true,
      fields: { title: "  Approved  " },
    });
    expect(save).toHaveBeenCalledExactlyOnceWith({
      type: "update",
      id: detail.id,
      revision: 7,
      patch: { title: "Approved" },
    });
    expect(result.current.hasRetainedDraft).toBe(false);
    act(() => result.current.changeField("description", "Retry"));
    expect(result.current.editor?.paused).toBe(false);
  });
});
