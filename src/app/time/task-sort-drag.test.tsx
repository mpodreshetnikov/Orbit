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
  function Example() {
    const drag = useTaskSortDrag({ resolveDrop, commitDrop });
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
  const view = render(
    <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
      <Example />
    </NextIntlClientProvider>,
  );
  const target = screen.getByTestId("target");
  const targetRow = target.parentElement!;
  const targetRect = rect(160, 200);
  vi.spyOn(targetRow, "getBoundingClientRect").mockReturnValue(targetRect);
  Object.defineProperty(document, "elementFromPoint", {
    configurable: true,
    value: vi.fn().mockReturnValue(target),
  });
  const area = screen.getByTestId("scroll-area");
  const scrollBy = vi.fn();
  Object.defineProperties(area, {
    scrollHeight: { value: 500 },
    clientHeight: { value: 180 },
    scrollBy: { value: scrollBy },
  });
  vi.spyOn(area, "getBoundingClientRect").mockReturnValue(rect(20, 200));
  const handle = screen.getByRole("button", { name: "Drag to move Source task" });
  return { view, handle, resolveDrop, commitDrop, drop, targetRect, scrollBy };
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
});
