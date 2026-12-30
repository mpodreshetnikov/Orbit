import React from "react";
import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { beforeEach, describe, expect, it, vi } from "vitest";
import messages from "@/messages/en.json";
import type { ReportInput, WorkSlice } from "@/hooks/use-time-reports";
import type { TimeWorkspace } from "@/hooks/use-time-workspace";
import type { TrackingEntryTarget } from "./tracking-entry";
import { TimeRecordDrawer, TimeReportRecords, WorkDuration } from "./time-report-records";

const hooks = vi.hoisted(() => ({ slices: vi.fn() }));
vi.mock("@/hooks/use-time-reports", () => ({ useTimeWorkSlices: hooks.slices }));
vi.mock("./tracking-records", () => ({
  TrackingRecordActions: ({ intervalId }: { intervalId: string }) => (
    <button type="button">Edit {intervalId}</button>
  ),
}));
vi.mock("./tracking-entry", () => ({
  TrackingEntryDialog: ({
    target,
    onClose,
  }: {
    target: TrackingEntryTarget;
    onClose: () => void;
  }) => (
    <div role="dialog" aria-label="Manual entry">
      {target.kind === "create" && target.date}
      <button type="button" onClick={onClose}>
        Cancel entry
      </button>
    </div>
  ),
}));

const data = { me: { id: "me", role: "owner", kind: "human" } } as TimeWorkspace;
const input: ReportInput = {
  workspaceId: "home",
  members: [],
  from: "2026-03-08T00:00:00Z",
  to: "2026-03-11T00:00:00Z",
  filters: {},
  group: "task",
};
const slice: WorkSlice = {
  interval_id: "primary",
  session_id: "session",
  member_id: "me",
  day: "2026-03-08",
  start_at: "2026-03-08T06:30:00Z",
  end_at: "2026-03-08T07:15:00Z",
  tz: "America/New_York",
  source: "manual",
  duration_seconds: 2700,
  revision: 3,
  session_revision: 5,
  task_id: "prune",
  task_id_snapshot: "prune",
  task_identifier_snapshot: "H-4",
  task_title_snapshot: "Prune trees",
  team_id_snapshot: "house",
  team_name_snapshot: "House",
  project_id_snapshot: "a",
  project_name_snapshot: "Apple trees",
  direction_id_snapshot: null,
  direction_name_snapshot: null,
  note: "Before breakfast",
  title: null,
  plan_id: null,
  is_time_approximate: false,
  is_unplanned: false,
  is_edited: false,
  is_running: false,
  is_parallel: false,
  needs_review: true,
};

function frame(node: React.ReactNode) {
  return (
    <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
      {node}
    </NextIntlClientProvider>
  );
}

beforeEach(() => {
  hooks.slices.mockReset().mockReturnValue({ data: [] });
});

describe("Recorded time duration", () => {
  it.each([
    [0, "0 min"],
    [1, "<1 min"],
    [59, "<1 min"],
    [60, "1 min"],
    [3599, "59 min"],
    [3600, "1:00"],
    [3661, "1:01"],
    [7140, "1:59"],
  ] as const)("shows %d seconds as %s and retains the exact seconds", (seconds, label) => {
    render(frame(<WorkDuration seconds={seconds} />));
    expect(screen.getByText(label)).toHaveAttribute("title", `${seconds} sec`);
  });
});

describe("Time record details", () => {
  it("applies the local filter, groups separate intervals by session, and keeps ownership on each row", () => {
    const teamRecord = {
      ...slice,
      member_id: "other",
      interval_id: "other",
      start_at: "2026-03-08T07:15:00Z",
      end_at: "2026-03-08T07:30:00Z",
      project_name_snapshot: null,
      note: null,
      is_running: true,
      needs_review: false,
      duration_seconds: 900,
    };
    hooks.slices.mockReturnValue({
      data: [
        slice,
        teamRecord,
        {
          ...slice,
          interval_id: "other-day",
          day: "2026-03-09",
          task_title_snapshot: null,
          title: "Afternoon review",
        },
        {
          ...slice,
          interval_id: "filtered",
          session_id: "hidden",
          task_title_snapshot: "Filtered task",
        },
      ],
    });
    render(
      frame(
        <TimeReportRecords
          data={data}
          scope={{ input, include: (row) => row.interval_id !== "filtered" }}
        />,
      ),
    );
    expect(screen.queryByText("Filtered task")).not.toBeInTheDocument();
    expect(screen.getAllByRole("heading", { level: 3 })).toHaveLength(2);
    const summary = screen.getByText("Prune trees").closest("summary");
    if (!summary) throw new Error("Missing session disclosure");
    expect(within(summary).getByText("1:00")).toHaveAttribute("title", "3600 sec");
    fireEvent.click(summary);
    const details = summary.closest("details");
    if (!details) throw new Error("Missing session details");
    const records = within(details);
    expect(records.getByText(/1:30 AM–3:15 AM/)).toBeVisible();
    expect(records.getByText(/3:15 AM–3:30 AM/)).toBeVisible();
    expect(records.getByText("Manual · House · Apple trees · Needs review")).toBeVisible();
    expect(records.getByText("Manual · House · Timer running")).toBeVisible();
    expect(records.getByText("Before breakfast")).toBeVisible();
    expect(records.getByRole("button", { name: "Edit primary" })).toBeVisible();
    expect(records.queryByRole("button", { name: "Edit other" })).not.toBeInTheDocument();
    expect(screen.getByText("Afternoon review")).toBeVisible();
  });

  it("preserves paging for filtered results and locks both controls during a fetch", () => {
    const pageRows = Array.from({ length: 50 }, (_, index) => ({
      ...slice,
      interval_id: `row-${index}`,
    }));
    let fetching = false;
    hooks.slices.mockImplementation((_input, page) => ({
      data: page === 0 ? pageRows : [slice],
      isFetching: fetching,
    }));
    const component = () =>
      frame(
        <TimeReportRecords
          data={data}
          scope={{ input, include: (row) => row.interval_id === "primary" }}
        />,
      );
    const view = render(component());
    const next = () => screen.getByRole("button", { name: "Next page" });
    const previous = () => screen.getByRole("button", { name: "Previous page" });
    expect(screen.getByText("No time records for these filters.")).toBeVisible();
    expect(next()).toBeEnabled();
    expect(previous()).toBeDisabled();
    fetching = true;
    view.rerender(component());
    expect(next()).toBeDisabled();
    expect(previous()).toBeDisabled();
    fetching = false;
    view.rerender(component());
    fireEvent.click(next());
    expect(hooks.slices).toHaveBeenLastCalledWith(input, 1, 50);
    expect(screen.getByText("Page 2")).toBeVisible();
    expect(next()).toBeDisabled();
    fireEvent.click(previous());
    expect(hooks.slices).toHaveBeenLastCalledWith(input, 0, 50);
    expect(screen.getByText("Page 1")).toBeVisible();
  });

  it("distinguishes loading from an empty result and retries the failed fetch", () => {
    hooks.slices.mockReturnValueOnce({ isPending: true });
    const component = () => frame(<TimeReportRecords data={data} scope={{ input }} />);
    const view = render(component());
    expect(screen.getByRole("status")).toHaveTextContent("Loading");
    expect(screen.queryByText("No time records for these filters.")).not.toBeInTheDocument();
    const refetch = vi.fn();
    hooks.slices.mockReturnValue({ isError: true, refetch });
    view.rerender(component());
    expect(screen.getByRole("alert")).toHaveTextContent("Could not load time records.");
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(refetch).toHaveBeenCalledOnce();
  });

  it("prefills the active date for manual entry and does not offer entry to guests", () => {
    const view = render(
      frame(<TimeReportRecords data={data} scope={{ input }} date="2026-03-09" />),
    );
    fireEvent.click(screen.getByRole("button", { name: "Add time" }));
    const manual = within(screen.getByRole("dialog", { name: "Manual entry" }));
    expect(manual.getByText("2026-03-09")).toBeVisible();
    fireEvent.click(manual.getByRole("button", { name: "Cancel entry" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    view.rerender(
      frame(
        <TimeReportRecords
          data={{ ...data, me: { ...data.me, role: "guest" } }}
          scope={{ input }}
          date="2026-03-09"
        />,
      ),
    );
    expect(screen.queryByRole("button", { name: "Add time" })).not.toBeInTheDocument();
  });

  it("labels the drawer and closes it from the keyboard", async () => {
    const onClose = vi.fn();
    render(frame(<TimeRecordDrawer data={data} scope={{ input }} onClose={onClose} />));
    expect(screen.getByRole("dialog", { name: "Time records" })).toBeVisible();
    await userEvent.setup().keyboard("{Escape}");
    expect(onClose).toHaveBeenCalledOnce();
  });
});
