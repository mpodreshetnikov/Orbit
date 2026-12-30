import React from "react";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { beforeEach, describe, expect, it, vi } from "vitest";
import messages from "@/messages/en.json";
import { TimeTrackingError } from "@/hooks/use-time-tracking";
import type { TimeWorkspace } from "@/hooks/use-time-workspace";
import { TrackingEntryDialog } from "./tracking-entry";
import { trackingDurationMinutes, trackingEntryRange } from "./tracking-entry-model";

const mock = vi.hoisted(() => ({ mutate: vi.fn(), entries: vi.fn() }));
vi.mock("@/hooks/use-time-tracking-entries", () => ({
  useTimeWorkEntries: mock.entries,
  useTimeWorkMutation: () => ({ mutateAsync: mock.mutate }),
}));
vi.mock("@/hooks/use-time-catalog", () => ({
  useTimeCatalog: () => ({ data: { projects: [], teams: [] } }),
}));
vi.mock("@/hooks/use-time-tasks", () => ({ useTimeTasks: () => ({ data: { tasks: [] } }) }));
vi.mock("./tracking-timer", () => ({ useTrackingTimer: () => undefined }));

const workspace = {
  workspace: { id: "w", time_zone: "UTC" },
  me: { id: "m", role: "owner", kind: "human" },
  links: [{ member_id: "m", team_id: "a" }],
  teams: [{ id: "a", key: "A", name: "Team" }],
  settings: { time_zone: null, show_time_tracking: true },
} as TimeWorkspace;

function open() {
  const close = vi.fn();
  render(
    <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
      <TrackingEntryDialog
        data={workspace}
        target={{ kind: "create", date: "2026-01-02" }}
        onClose={close}
      />
    </NextIntlClientProvider>,
  );
  return {
    close,
    user: userEvent.setup(),
    dialog: within(screen.getByRole("dialog", { name: "Add time" })),
  };
}

beforeEach(() => {
  mock.entries.mockReset().mockReturnValue({ data: [] });
  mock.mutate.mockReset().mockResolvedValue({});
});

describe("Manual time entry", () => {
  it.each(["90", "1:30", "1h30m", "1ч 30мин"])("reads %s as 90 minutes", (duration) => {
    expect(trackingDurationMinutes(duration)).toBe(90);
  });

  it("uses elapsed time across a DST boundary", () => {
    expect(
      trackingEntryRange({
        date: "2026-03-08",
        start: "0130",
        end: "03:30",
        duration: "",
        mode: "end",
        zone: "America/New_York",
        now: Date.parse("2026-03-09T00:00:00Z"),
      }),
    ).toEqual({ start_at: "2026-03-08T06:30:00.000Z", end_at: "2026-03-08T07:30:00.000Z" });
  });

  it("saves an overnight record as one interval", async () => {
    const { user, close, dialog } = open();
    await user.clear(dialog.getByLabelText("Start"));
    await user.type(dialog.getByLabelText("Start"), "2230");
    await user.clear(dialog.getByLabelText("Duration"));
    await user.type(dialog.getByLabelText("Duration"), "25h");
    await user.click(dialog.getByRole("button", { name: "Save" }));
    expect(dialog.getByText(/Enter a valid start and a duration/)).toBeVisible();
    expect(mock.mutate).not.toHaveBeenCalled();
    await user.clear(dialog.getByLabelText("Duration"));
    await user.type(dialog.getByLabelText("Duration"), "2h");
    await user.click(dialog.getByRole("button", { name: "Save" }));
    expect(mock.mutate).toHaveBeenLastCalledWith({
      requestId: expect.any(String),
      fields: { start_at: "2026-01-02T22:30:00.000Z", end_at: "2026-01-03T00:30:00.000Z" },
    });
    expect(close).toHaveBeenCalledOnce();
  });

  it("names the conflicting record and shifts only on explicit selection", async () => {
    mock.mutate.mockRejectedValueOnce(new TimeTrackingError("23P01"));
    mock.entries.mockImplementation((workspaceId) => ({
      data: workspaceId
        ? [
            {
              id: "existing",
              task_title_snapshot: "Morning call",
              source: "manual",
              session: {},
              start_at: "2026-01-02T09:00:00Z",
              end_at: "2026-01-02T09:30:00Z",
            },
          ]
        : [],
    }));
    const { user, dialog } = open();
    await user.click(dialog.getByRole("button", { name: "Save" }));
    expect(await dialog.findByText(/Morning call/)).toBeVisible();
    expect(mock.mutate).toHaveBeenCalledOnce();
    await user.click(dialog.getByRole("button", { name: /Shift to.*09:30–10:30/ }));
    expect(mock.mutate).toHaveBeenLastCalledWith({
      requestId: expect.any(String),
      fields: { start_at: "2026-01-02T09:30:00.000Z", end_at: "2026-01-02T10:30:00.000Z" },
    });
  });
});
