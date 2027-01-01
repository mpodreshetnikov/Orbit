import React from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { expect, it, vi } from "vitest";
import type { TimeTask, TimeTaskState } from "@/hooks/use-time-tasks";
import messages from "@/messages/en.json";
import { TaskTransitionDialog, type TaskTransition } from "./task-transition";

const labels = messages.time.task;
const task = { id: "parent", title: "Release checklist" } as TimeTask;
const completed = { id: "done", type: "completed" } as TimeTaskState;

function show(
  transition: Partial<TaskTransition>,
  options: { busy?: boolean; offline?: boolean; error?: string } = {},
) {
  const proceed = vi.fn();
  const close = vi.fn();
  render(
    <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
      <TaskTransitionDialog
        transition={{
          task,
          state: completed,
          family: true,
          openCount: 2,
          blockers: [],
          ...transition,
        }}
        busy={options.busy ?? false}
        offline={options.offline ?? false}
        error={options.error ?? null}
        close={close}
        proceed={proceed}
      />
    </NextIntlClientProvider>,
  );
  return { proceed, close };
}

it("offers distinct choices for canceling a parent and its remaining family", () => {
  const { proceed } = show({
    state: { ...completed, type: "canceled" },
    blockers: ["Publish changelog"],
  });
  expect(screen.getByRole("dialog", { name: labels.cancelParent })).toBeVisible();
  expect(screen.getByText("Publish changelog")).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: labels.onlyParent }));
  fireEvent.click(screen.getByRole("button", { name: labels.cancelWholeFamily }));
  expect(proceed.mock.calls).toEqual([["parent"], ["all"]]);
});

it("shows completion rather than cancellation and blocks actions while offline", () => {
  const { proceed } = show({}, { offline: true, error: "Changes require a connection" });

  expect(screen.getByRole("dialog", { name: labels.completeParent })).toBeVisible();
  expect(screen.getByRole("alert")).toHaveTextContent("Changes require a connection");
  expect(screen.queryByText(labels.blockedWarning)).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: labels.onlyParent })).toBeDisabled();
  expect(screen.getByRole("button", { name: labels.completeAll })).toBeDisabled();
  expect(proceed).not.toHaveBeenCalled();
});

it("allows a single blocked transition without a family mode", () => {
  const { proceed } = show({ family: false, blockers: ["Dependency"] });
  expect(screen.getByRole("dialog", { name: labels.taskBlocked })).toBeVisible();
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();

  fireEvent.click(screen.getByRole("button", { name: labels.continueTransition }));

  expect(proceed).toHaveBeenCalledExactlyOnceWith();
});

it("does not start a single transition during an active save", () => {
  show({ family: false }, { busy: true });
  expect(screen.getByRole("button", { name: labels.continueTransition })).toBeDisabled();
});

it.each([true, false])("handles Escape while saving is %s", (busy) => {
  const { close, proceed } = show({}, { busy });
  const cancel = screen.getByRole("button", { name: messages.common.cancel });
  if (busy) expect(cancel).toBeDisabled();
  else expect(cancel).toBeEnabled();
  fireEvent.keyDown(cancel, { key: "Escape" });
  expect(close).toHaveBeenCalledTimes(busy ? 0 : 1);
  expect(proceed).not.toHaveBeenCalled();
});
