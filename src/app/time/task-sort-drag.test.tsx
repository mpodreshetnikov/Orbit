import React from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import messages from "@/messages/en.json";
import { TaskSortHandle, TaskSortPreview, useTaskSortDrag } from "./task-sort-drag";

function rect(top: number, bottom: number) {
  return {
    x: 0,
    y: top,
    left: 0,
    right: 320,
    top,
    bottom,
    width: 320,
    height: bottom - top,
    toJSON: () => ({}),
  };
}

function show() {
  const drop = { id: "target", markerId: "target", zone: "after" as const };
  const resolveDrop = vi.fn().mockReturnValue(drop);
  const commitDrop = vi.fn();
  const previewChanged = vi.fn();
  function Example({
    resolve,
    commit,
  }: {
    resolve: typeof resolveDrop;
    commit: typeof commitDrop;
  }) {
    const drag = useTaskSortDrag({ resolveDrop: resolve, commitDrop: commit });
    React.useEffect(() => {
      previewChanged(drag.preview);
    }, [drag.preview]);
    return (
      <div data-testid="scroll-area" style={{ overflowY: "auto" }}>
        <div data-task-sort-row="source">
          <TaskSortHandle
            title="Source task"
            phoneMode
            handleProps={drag.handle("source", "Source task")}
          />
        </div>
        <div data-task-sort-row="target">
          <span data-testid="target">Destination</span>
        </div>
        <TaskSortPreview preview={drag.preview} />
      </div>
    );
  }
  const tree = (resolve = resolveDrop, commit = commitDrop) => (
    <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
      <Example resolve={resolve} commit={commit} />
    </NextIntlClientProvider>
  );
  const view = render(tree());
  const target = screen.getByTestId("target");
  const targetRow = target.parentElement!;
  const targetRect = rect(160, 200);
  vi.spyOn(targetRow, "getBoundingClientRect").mockReturnValue(targetRect);
  const hitTest = vi.fn().mockReturnValue(target);
  Object.defineProperty(document, "elementFromPoint", {
    configurable: true,
    value: hitTest,
  });
  const area = screen.getByTestId("scroll-area");
  const scrollBy = vi.fn();
  Object.defineProperties(area, {
    scrollHeight: { configurable: true, value: 500 },
    clientHeight: { value: 180 },
    scrollBy: { configurable: true, value: scrollBy },
  });
  vi.spyOn(area, "getBoundingClientRect").mockReturnValue(rect(20, 200));
  const handle = screen.getByRole("button", { name: "Drag to move Source task" });
  return {
    view,
    area,
    handle,
    hitTest,
    resolveDrop,
    previewChanged,
    commitDrop,
    drop,
    targetRect,
    scrollBy,
    update: (resolve: typeof resolveDrop, commit: typeof commitDrop) =>
      view.rerender(tree(resolve, commit)),
  };
}

let elementFromPoint: PropertyDescriptor | undefined;
beforeEach(() => {
  elementFromPoint = Object.getOwnPropertyDescriptor(document, "elementFromPoint");
  vi.useFakeTimers();
  vi.stubGlobal("innerWidth", 320);
  vi.stubGlobal("innerHeight", 240);
  vi.stubGlobal("matchMedia", vi.fn().mockReturnValue({ matches: false }));
  vi.spyOn(window, "requestAnimationFrame").mockReturnValue(17);
  vi.spyOn(window, "cancelAnimationFrame").mockImplementation(() => undefined);
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  if (elementFromPoint) Object.defineProperty(document, "elementFromPoint", elementFromPoint);
  else Reflect.deleteProperty(document, "elementFromPoint");
});

describe("task pointer sorting", () => {
  it("activates a mouse drag after movement, scrolls the nearest container, and commits the matching pointer", () => {
    const { handle, commitDrop, drop, resolveDrop, targetRect, scrollBy } = show();
    const pointer = { pointerId: 7, pointerType: "mouse", button: 0 };
    expect(handle).toHaveAttribute("tabindex", "-1");
    expect(handle).toHaveAttribute("title", "Drag to move Source task");
    fireEvent.pointerDown(handle, { ...pointer, clientX: 20, clientY: 100 });
    fireEvent.pointerMove(handle, { ...pointer, clientX: 22, clientY: 100 });
    expect(screen.queryByText("Source task")).not.toBeInTheDocument();
    fireEvent.pointerMove(handle, { ...pointer, clientX: 305, clientY: 195 });

    expect(screen.getByText("Source task")).toHaveStyle({ left: "120px", top: "188px" });
    expect(resolveDrop).toHaveBeenLastCalledWith("source", "target", 195, targetRect);
    expect(scrollBy).toHaveBeenCalledWith({ top: 10, behavior: "instant" });
    fireEvent.pointerUp(handle, { ...pointer, pointerId: 8, clientX: 305, clientY: 195 });
    expect(commitDrop).not.toHaveBeenCalled();

    fireEvent.pointerUp(handle, { ...pointer, clientX: 305, clientY: 195 });
    expect(commitDrop).toHaveBeenCalledExactlyOnceWith("source", drop);
    expect(window.cancelAnimationFrame).toHaveBeenCalledWith(17);
    expect(screen.queryByText("Source task")).not.toBeInTheDocument();
  });

  it("lets a moving touch scroll, activates on a stationary hold, and cancels with Escape", () => {
    const { handle, commitDrop, scrollBy } = show();
    const touch = { pointerId: 3, pointerType: "touch", button: 0, clientX: 20, clientY: 100 };
    fireEvent.pointerDown(handle, touch);
    fireEvent.pointerMove(handle, { ...touch, clientY: 120 });
    act(() => vi.advanceTimersByTime(350));
    expect(screen.queryByText("Source task")).not.toBeInTheDocument();

    fireEvent.pointerDown(handle, touch);
    fireEvent.pointerMove(handle, { ...touch, clientY: 108 });
    expect(screen.queryByText("Source task")).not.toBeInTheDocument();
    act(() => vi.advanceTimersByTime(349));
    expect(screen.queryByText("Source task")).not.toBeInTheDocument();
    act(() => vi.advanceTimersByTime(1));
    expect(screen.getByText("Source task")).toBeInTheDocument();
    expect(scrollBy).not.toHaveBeenCalled();

    fireEvent.keyDown(window, { key: "ArrowUp" });
    expect(screen.getByText("Source task")).toBeInTheDocument();
    fireEvent.keyDown(window, { key: "Escape" });
    expect(window.cancelAnimationFrame).toHaveBeenCalledWith(17);
    expect(screen.queryByText("Source task")).not.toBeInTheDocument();
    fireEvent.pointerUp(handle, touch);
    expect(commitDrop).not.toHaveBeenCalled();
  });

  it("cleans up an active frame when the sort controls unmount", () => {
    const { handle, view } = show();
    const pointer = { pointerId: 1, pointerType: "mouse", button: 0, clientX: 15, clientY: 100 };
    fireEvent.pointerDown(handle, pointer);
    fireEvent.pointerMove(handle, { ...pointer, clientY: 115 });
    expect(screen.getByText("Source task")).toBeInTheDocument();

    view.unmount();

    expect(window.cancelAnimationFrame).toHaveBeenCalledWith(17);
  });

  it("ignores secondary presses and other pointers while preserving the original drag", () => {
    const { handle, commitDrop, drop } = show();
    const capture = vi.fn();
    Object.defineProperty(handle, "setPointerCapture", { value: capture });
    const mouse = { pointerId: 7, pointerType: "mouse", button: 0, clientX: 24, clientY: 100 };
    const other = { ...mouse, pointerId: 9, clientY: 120 };
    fireEvent.pointerDown(handle, { ...mouse, button: 2 });
    fireEvent.pointerMove(handle, { ...mouse, clientY: 130 });
    expect(screen.queryByText("Source task")).not.toBeInTheDocument();

    fireEvent.pointerDown(handle, mouse);
    act(() => vi.advanceTimersByTime(350));
    expect(screen.queryByText("Source task")).not.toBeInTheDocument();
    fireEvent.pointerDown(handle, other);
    fireEvent.pointerMove(handle, { ...other, clientY: 145 });
    expect(screen.queryByText("Source task")).not.toBeInTheDocument();
    fireEvent.pointerMove(handle, { ...mouse, clientY: 104 });
    expect(screen.queryByText("Source task")).not.toBeInTheDocument();
    fireEvent.pointerMove(handle, { ...mouse, clientY: 105 });
    expect(screen.getByText("Source task")).toBeVisible();

    fireEvent.pointerUp(handle, other);
    expect(screen.getByText("Source task")).toBeVisible();
    expect(commitDrop).not.toHaveBeenCalled();
    fireEvent.pointerUp(handle, { ...mouse, clientY: 105 });
    expect(capture).toHaveBeenCalledExactlyOnceWith(mouse.pointerId);
    expect(commitDrop).toHaveBeenCalledExactlyOnceWith("source", drop);
    expect(screen.queryByText("Source task")).not.toBeInTheDocument();
  });

  it("scrolls the viewport upwards at reduced speed when only the document body can scroll", () => {
    const { area, handle, scrollBy, commitDrop } = show();
    Object.defineProperty(area, "scrollHeight", { value: area.clientHeight });
    const scrollViewport = vi.spyOn(window, "scrollBy").mockImplementation(() => undefined);
    vi.mocked(window.matchMedia).mockReturnValue({ matches: true } as MediaQueryList);
    const mouse = { pointerId: 7, pointerType: "mouse", button: 0, clientX: 24 };
    const body = document.body;
    const overflow = body.style.overflowY;
    body.style.overflowY = "auto";
    vi.spyOn(body, "scrollHeight", "get").mockReturnValue(600);
    vi.spyOn(body, "clientHeight", "get").mockReturnValue(240);
    try {
      fireEvent.pointerDown(handle, { ...mouse, clientY: 100 });
      fireEvent.pointerMove(handle, { ...mouse, clientX: -10, clientY: 18 });
    } finally {
      body.style.overflowY = overflow;
    }

    expect(scrollBy).not.toHaveBeenCalled();
    expect(scrollViewport).toHaveBeenCalledExactlyOnceWith({ top: -6, behavior: "instant" });
    expect(screen.getByText("Source task")).toHaveStyle({ left: "8px", top: "34px" });
    fireEvent.pointerCancel(handle, mouse);
    expect(commitDrop).not.toHaveBeenCalled();
    expect(screen.queryByText("Source task")).not.toBeInTheDocument();
  });

  it("follows horizontal and vertical movement and only scrolls outside the panel's edge boundary", () => {
    const { handle, scrollBy, previewChanged } = show();
    const frame = vi.mocked(window.requestAnimationFrame);
    const mouse = { pointerId: 4, pointerType: "mouse", button: 0 };
    fireEvent.pointerDown(handle, { ...mouse, clientX: 20, clientY: 100 });
    fireEvent.pointerMove(handle, { ...mouse, clientX: 20, clientY: 65 });
    expect(screen.getByText("Source task")).toHaveStyle({ left: "32px", top: "81px" });
    expect(scrollBy).not.toHaveBeenCalled();

    const move = (clientX: number, clientY: number) => {
      fireEvent.pointerMove(handle, { ...mouse, clientX, clientY });
      act(() => frame.mock.calls.at(-1)?.[0](0));
    };
    previewChanged.mockClear();
    move(20, 65);
    expect(previewChanged).not.toHaveBeenCalled();
    move(44, 65);
    expect(previewChanged).toHaveBeenCalledOnce();
    expect(screen.getByText("Source task")).toHaveStyle({ left: "56px", top: "81px" });
    expect(scrollBy).not.toHaveBeenCalled();
    move(44, 64);
    expect(screen.getByText("Source task")).toHaveStyle({ left: "56px", top: "80px" });
    expect(scrollBy).toHaveBeenNthCalledWith(1, { top: -1, behavior: "instant" });
    move(44, 155);
    expect(scrollBy).toHaveBeenCalledTimes(1);
    move(44, 156);
    expect(scrollBy).toHaveBeenNthCalledWith(2, { top: 1, behavior: "instant" });
  });

  it("updates a stationary preview as rows and gaps scroll under the pointer", () => {
    const { handle, resolveDrop, previewChanged, drop } = show();
    const frame = vi.mocked(window.requestAnimationFrame);
    const mouse = { pointerId: 7, pointerType: "mouse", button: 0, clientX: 24 };
    fireEvent.pointerDown(handle, { ...mouse, clientY: 100 });
    fireEvent.pointerMove(handle, { ...mouse, clientY: 190 });
    const next = { ...drop, id: "next" };
    const before = { ...next, zone: "before" };
    for (const destination of [
      next,
      before,
      { ...before, markerId: "parent" },
      undefined,
      undefined,
      drop,
    ]) {
      resolveDrop.mockReturnValue(destination);
      act(() => frame.mock.calls.at(-1)?.[0](0));
      expect(previewChanged).toHaveBeenLastCalledWith(
        expect.objectContaining({ drop: destination }),
      );
      expect(screen.getByText("Source task")).toHaveStyle({ left: "36px", top: "188px" });
    }
    fireEvent.pointerCancel(handle, mouse);
    expect(screen.queryByText("Source task")).not.toBeInTheDocument();
  });

  it("uses the latest destination and callback and drops nothing over a gap", () => {
    const { handle, hitTest, update, resolveDrop, commitDrop, drop } = show();
    const frame = vi.mocked(window.requestAnimationFrame);
    const mouse = { pointerId: 7, pointerType: "mouse", button: 0, clientX: 24, clientY: 100 };
    fireEvent.pointerDown(handle, mouse);
    fireEvent.pointerMove(handle, { ...mouse, clientY: 145 });
    expect(screen.getByText("Source task")).toHaveStyle({ top: "161px" });

    const replacement = { ...drop, id: "changed", markerId: "descendant", zone: "before" };
    const nextResolve = vi.fn().mockReturnValue(replacement);
    const nextCommit = vi.fn();
    update(nextResolve, nextCommit);
    fireEvent.pointerMove(handle, { ...mouse, clientY: 154 });
    expect(frame).toHaveBeenCalledTimes(1);
    act(() => frame.mock.calls[0][0](0));
    expect(screen.getByText("Source task")).toHaveStyle({ top: "170px" });
    fireEvent.pointerUp(handle, { ...mouse, clientY: 154 });
    expect(nextCommit).toHaveBeenCalledExactlyOnceWith("source", replacement);
    expect(commitDrop).not.toHaveBeenCalled();
    expect(resolveDrop).toHaveBeenCalledTimes(1);

    hitTest.mockReturnValue(null);
    fireEvent.pointerDown(handle, mouse);
    fireEvent.pointerMove(handle, { ...mouse, clientY: 145 });
    expect(screen.getByText("Source task")).toBeVisible();
    fireEvent.pointerUp(handle, { ...mouse, clientY: 145 });
    expect(nextCommit).toHaveBeenCalledTimes(1);
    expect(screen.queryByText("Source task")).not.toBeInTheDocument();
    act(() => frame.mock.calls.at(-1)?.[0](1));
    expect(screen.queryByText("Source task")).not.toBeInTheDocument();

    Reflect.deleteProperty(document, "elementFromPoint");
    fireEvent.pointerDown(handle, mouse);
    fireEvent.pointerMove(handle, { ...mouse, clientY: 145 });
    expect(screen.getByText("Source task")).toBeVisible();
    fireEvent.pointerUp(handle, { ...mouse, clientY: 145 });
    expect(nextCommit).toHaveBeenCalledTimes(1);
    expect(screen.queryByText("Source task")).not.toBeInTheDocument();
  });

  it("cancels the touch hold timer on pointer cancellation or unmount and suppresses the grip context menu", () => {
    const { handle, view, resolveDrop, commitDrop } = show();
    const touch = { pointerId: 7, pointerType: "touch", button: 0, clientX: 24, clientY: 100 };
    const timers = vi.getTimerCount();
    expect(fireEvent.contextMenu(handle)).toBe(false);
    fireEvent.pointerDown(handle, touch);
    expect(vi.getTimerCount()).toBe(timers + 1);
    fireEvent.pointerCancel(handle, touch);
    expect(vi.getTimerCount()).toBe(timers);
    expect(window.cancelAnimationFrame).not.toHaveBeenCalled();
    fireEvent.lostPointerCapture(handle, touch);
    expect(window.cancelAnimationFrame).not.toHaveBeenCalled();
    fireEvent.pointerDown(handle, touch);
    expect(vi.getTimerCount()).toBe(timers + 1);
    view.unmount();
    expect(vi.getTimerCount()).toBe(timers);
    act(() => vi.advanceTimersByTime(350));
    expect(resolveDrop).not.toHaveBeenCalled();
    expect(commitDrop).not.toHaveBeenCalled();
  });

  it.each([rect(250, 400), rect(160, 160)])(
    "keeps the preview when a panel has no visible height",
    (panel) => {
      const { handle, area, scrollBy } = show();
      vi.mocked(area.getBoundingClientRect).mockReturnValue(panel);
      const mouse = { pointerId: 7, pointerType: "mouse", button: 0, clientX: 24 };
      fireEvent.pointerDown(handle, { ...mouse, clientY: 100 });
      fireEvent.pointerMove(handle, { ...mouse, clientY: 40 });

      expect(screen.getByText("Source task")).toHaveStyle({ top: "56px" });
      expect(scrollBy).not.toHaveBeenCalled();
    },
  );

  it("can still reorder when the scroll container has no scrollBy method", () => {
    const { handle, area, commitDrop, drop } = show();
    Reflect.deleteProperty(area, "scrollBy");
    const mouse = { pointerId: 7, pointerType: "mouse", button: 0, clientX: 24 };
    fireEvent.pointerDown(handle, { ...mouse, clientY: 100 });
    fireEvent.pointerMove(handle, { ...mouse, clientY: 195 });
    expect(screen.getByText("Source task")).toBeVisible();
    fireEvent.pointerUp(handle, { ...mouse, clientY: 195 });
    expect(commitDrop).toHaveBeenCalledExactlyOnceWith("source", drop);
    expect(screen.queryByText("Source task")).not.toBeInTheDocument();
  });
});
