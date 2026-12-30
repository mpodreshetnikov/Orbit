import React from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { beforeEach, expect, it, vi } from "vitest";
import type { TimeTask } from "@/hooks/use-time-tasks";
import messages from "@/messages/en.json";
import { TaskRowMenu } from "./task-row-menu";

const tracking = vi.hoisted(() => ({ use: vi.fn(), openStart: vi.fn() }));
vi.mock("./tracking-timer", () => ({ useTrackingTimer: tracking.use }));

const task = { id: "task-1", title: "Review plan", archived_at: null } as TimeTask;
const menuName = "Actions for Review plan";

function show(
  row: TimeTask = task,
  actions: React.ComponentProps<typeof TaskRowMenu>["actions"] = [],
) {
  return render(
    <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
      <TaskRowMenu task={row} actions={actions} busy={false} />
    </NextIntlClientProvider>,
  );
}

beforeEach(() => {
  tracking.use.mockReset().mockReturnValue({
    canUse: true,
    show: true,
    openStart: tracking.openStart,
  });
  tracking.openStart.mockReset();
});

it("offers the timer for an active task when tracking is available and shown", () => {
  show();

  fireEvent.keyDown(screen.getByRole("button", { name: menuName }), { key: "Enter" });
  fireEvent.click(screen.getByRole("menuitem", { name: messages.time.tracking.start }));

  expect(tracking.openStart).toHaveBeenCalledExactlyOnceWith({ taskId: task.id });
});

it.each([
  ["tracking is unavailable", { canUse: false, show: true }, task],
  ["tracking is hidden", { canUse: true, show: false }, task],
  ["the task was archived", { canUse: true, show: true }, { ...task, archived_at: "2028-03-01" }],
  ["there is no tracking context", null, task],
] as const)("omits an empty menu when %s", (_label, settings, row) => {
  tracking.use.mockReturnValue(settings);

  show(row);

  expect(screen.queryByRole("button", { name: menuName })).not.toBeInTheDocument();
});
