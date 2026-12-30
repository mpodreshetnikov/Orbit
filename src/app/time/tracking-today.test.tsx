import React from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { beforeEach, describe, expect, it, vi } from "vitest";
import messages from "@/messages/en.json";
import type { TrackingEntry } from "@/hooks/use-time-tracking-entries";
import type { TimeWorkspace } from "@/hooks/use-time-workspace";
import { TrackingActualScale, TrackingTodayRecords } from "./tracking-today";
import {
  trackingDaySlices,
  trackingDayTotals,
  trackingScalePositions,
} from "./tracking-today-model";

const capture = vi.hoisted(() => ({ mutate: vi.fn(), records: vi.fn() }));
vi.mock("@/hooks/use-time-tracking-entries", () => ({
  useTimeWorkMutation: () => ({ mutateAsync: capture.mutate }),
}));
vi.mock("./tracking-timer", () => ({ useTrackingTimer: () => undefined }));
vi.mock("./tracking-records", () => ({
  TrackingRecordList: ({ entries }: { entries: TrackingEntry[] }) => {
    capture.records(entries.map((entry) => entry.id));
    return <p>{entries.map((entry) => entry.id).join(",")}</p>;
  },
}));

const workspace = {
  workspace: { id: "w" },
  me: { id: "m", role: "owner", kind: "human" },
} as TimeWorkspace;
const date = "2026-03-08";
const now = Date.parse("2026-03-10T12:00:00Z");
function record(values: Partial<TrackingEntry>) {
  return {
    id: "s1",
    member_id: "m",
    session_id: "session",
    task_title_snapshot: "Logged work",
    start_at: "2026-03-08T06:30:00Z",
    end_at: "2026-03-08T07:30:00Z",
    tz: "America/New_York",
    source: "manual",
    revision: 3,
    session: { is_unplanned: false },
    ...values,
  } as TrackingEntry;
}
function show(component: React.ReactNode) {
  return render(
    <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
      {component}
    </NextIntlClientProvider>,
  );
}

beforeEach(() => {
  capture.mutate.mockReset().mockResolvedValue({});
  capture.records.mockClear();
});

describe("Actual time on Today", () => {
  it("clips by the recorded zone and merges concurrent intervals", () => {
    const slices = trackingDaySlices(
      [
        record({
          id: "overnight",
          start_at: "2026-03-08T04:30:00Z",
          end_at: "2026-03-08T06:30:00Z",
        }),
        record({
          id: "parallel",
          source: "timer",
          start_at: "2026-03-08T05:30:00Z",
          end_at: "2026-03-08T07:30:00Z",
        }),
      ],
      date,
      now,
    );
    expect(slices[0].startClipped).toBe(true);
    expect(trackingDayTotals(slices, now).actual).toBe(9000);
    expect(trackingScalePositions(slices, date).map((slice) => slice.lanes)).toEqual([2, 2]);
  });

  it("allows keyboard changes by one minute and disables the clipped boundary", () => {
    const slices = trackingDaySlices(
      [record({ start_at: "2026-03-08T04:30:00Z", end_at: "2026-03-08T06:30:00Z" })],
      date,
      now,
    );
    show(
      <TrackingActualScale
        slices={slices}
        data={workspace}
        date={date}
        now={now}
        hourHeight={68}
      />,
    );
    expect(screen.queryByRole("button", { name: /Adjust start/ })).not.toBeInTheDocument();
    fireEvent.keyDown(screen.getByRole("button", { name: /Adjust end/ }), { key: "ArrowDown" });
    expect(capture.mutate).toHaveBeenLastCalledWith({
      id: "s1",
      revision: 3,
      action: {
        type: "edit_interval",
        start_at: "2026-03-08T04:30:00.000Z",
        end_at: "2026-03-08T06:31:00.000Z",
      },
    });
  });

  it("shows approximate actuals off the scale without duplicating timed records", () => {
    const slices = trackingDaySlices(
      [
        record({ id: "timed" }),
        record({ id: "approximate", is_time_approximate: true, source: "from_plan" }),
      ],
      date,
      now,
    );
    show(<TrackingTodayRecords slices={slices} data={workspace} now={now} scale />);
    expect(capture.records).toHaveBeenCalledOnce();
    expect(capture.records).toHaveBeenCalledWith(["approximate"]);
    expect(screen.queryByText("timed")).not.toBeInTheDocument();
  });
});
