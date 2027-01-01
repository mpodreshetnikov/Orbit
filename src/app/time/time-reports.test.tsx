import React from "react";
import { renderToString } from "react-dom/server";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TimeExportLimit, type WorkReport, type WorkSlice } from "@/hooks/use-time-reports";
import type { TimeWorkspace } from "@/hooks/use-time-workspace";
import messages from "@/messages/en.json";
import { TimeReportExport } from "./time-report-export-controls";
import { readReportOptions } from "./time-report-model";
import { reportQuery } from "./time-report-scope";
import { ReportChart, ReportSummary, ReportTable } from "./time-report-views";
import { TimeReports } from "./time-reports";
import { TimeReportFilters } from "./time-report-filters";

const hooks = vi.hoisted(() => ({
  catalog: vi.fn(),
  report: vi.fn(),
  slices: vi.fn(),
  exportSlices: vi.fn(),
  audit: vi.fn(),
  create: vi.fn(),
}));

vi.mock("@/hooks/use-time-reports", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/hooks/use-time-reports")>()),
  useTimeWorkReport: hooks.report,
  useTimeWorkSlices: hooks.slices,
  useTimeExportSlices: () => ({ mutateAsync: hooks.exportSlices }),
  useTimeAuditExport: () => ({ mutateAsync: hooks.audit }),
}));
vi.mock("@/hooks/use-time-catalog", () => ({ useTimeCatalog: hooks.catalog }));
vi.mock("@/hooks/use-time-tasks", () => ({ useTimeTasks: () => ({ data: { tasks: [] } }) }));
vi.mock("@/hooks/use-time-tracking-entries", () => ({
  useTimeWorkEntries: () => ({ data: [] }),
  useTimeWorkMutation: () => ({ mutateAsync: hooks.create }),
}));

const me: TimeWorkspace["me"] = {
  id: "ana",
  display_name: "Ana",
  handle: "ana",
  kind: "human",
  role: "owner",
  status: "active",
  email: null,
};
const workspace: TimeWorkspace = {
  workspace: {
    id: "family",
    name: "Family",
    mode: "family",
    team_creation_policy: "admins",
    time_zone: "UTC",
  },
  me,
  settings: {
    member_id: me.id,
    time_zone: "America/New_York",
    show_time_tracking: true,
    closed_on_top: false,
    default_team_id: "garden",
  },
  members: [
    me,
    { ...me, id: "ben", display_name: "Ben", handle: "ben", role: "member" },
    { ...me, id: "agent", display_name: "Planner", kind: "agent", role: "agent" },
  ],
  teams: [
    { id: "garden", key: "G", name: "Garden", archived_at: null, color_index: 0 },
    { id: "house", key: "H", name: "House", archived_at: null, color_index: 1 },
    { id: "old", key: "O", name: "Archive", archived_at: "2026-03-01", color_index: 2 },
  ],
  links: [
    { member_id: "ana", team_id: "house", team_role: "member" },
    { member_id: "ben", team_id: "garden", team_role: "member" },
    { member_id: "agent", team_id: "garden", team_role: "member" },
  ],
  candidates: [],
};
const catalog = {
  projects: [
    { id: "a", name: "Apple trees" },
    { id: "z", name: "Zinnias" },
  ],
  directions: [
    { id: "spring", name: "Spring", deleted_at: null },
    { id: "summer", name: "Summer", deleted_at: "2026-03-01" },
  ],
  teams: [],
};
const zero = { manual: 0, timer: 0, from_plan: 0 };
const empty: WorkReport = {
  total_seconds: 0,
  overlap_seconds: 0,
  sum_by_task_seconds: 0,
  active_days: 0,
  task_count: 0,
  has_running: false,
  source_seconds: zero,
  rows: [],
  days: [],
};
const report: WorkReport = {
  total_seconds: 5400,
  overlap_seconds: 1800,
  sum_by_task_seconds: 7200,
  active_days: 2,
  task_count: 3,
  has_running: true,
  source_seconds: { manual: 2700, timer: 4440, from_plan: 60 },
  rows: [
    { group_id: "z", title: "Zinnias", seconds: 3600, source_seconds: { ...zero, timer: 3600 } },
    {
      group_id: "a",
      title: "Apple trees",
      seconds: 2700,
      source_seconds: { ...zero, manual: 2700 },
    },
    { group_id: null, title: null, seconds: 900, source_seconds: { ...zero, timer: 900 } },
  ],
  days: [
    { day: "2026-03-08", seconds: 2700 },
    { day: "2026-03-09", seconds: 2700 },
  ],
};
const slice: WorkSlice = {
  interval_id: "interval",
  session_id: "session",
  member_id: "ana",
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
  direction_id_snapshot: "spring",
  direction_name_snapshot: "Spring",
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

const reportUrl = "/time?section=reports&from=2026-03-08&to=2026-03-09";
const storage = "time:report:family:ana";

function show(data = workspace, url = reportUrl) {
  window.history.replaceState(null, "", url);
  const user = userEvent.setup();
  return {
    user,
    ...render(
      <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
        <TimeReports data={data} />
      </NextIntlClientProvider>,
    ),
  };
}
const select = (name: string) => screen.getByRole("combobox", { name });
const button = (name: string | RegExp) => screen.getByRole("button", { name });

beforeEach(() => {
  vi.setSystemTime(new Date("2026-03-09T14:30:00Z"));
  hooks.catalog.mockReset().mockReturnValue({ data: catalog });
  hooks.report.mockReset().mockReturnValue({ data: report });
  hooks.slices.mockReset().mockReturnValue({ data: [] });
  hooks.create.mockReset().mockResolvedValue({});
  hooks.exportSlices.mockReset().mockResolvedValue([slice]);
  hooks.audit.mockReset().mockResolvedValue(undefined);
});

afterEach(() => {
  window.history.replaceState(null, "", "/");
  window.localStorage.clear();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("Time reports", () => {
  it("renders the default local week before browser storage is available", () => {
    let markup: string;
    vi.stubGlobal("window", undefined);
    try {
      markup = renderToString(
        <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
          <TimeReports data={workspace} />
        </NextIntlClientProvider>,
      );
    } finally {
      vi.unstubAllGlobals();
    }
    const body = new DOMParser().parseFromString(markup, "text/html").body;
    const container = document.createElement("div");
    container.append(...body.childNodes);
    document.body.append(container);
    try {
      const reports = within(container);
      expect(reports.getByRole("combobox", { name: "Period" })).toHaveValue("this_week");
      const header = within(reports.getByRole("heading", { name: "Reports" }).closest("header")!);
      expect(header.getByText("Mar 9, 2026")).toBeInTheDocument();
      expect(header.getByText("Mar 15, 2026")).toBeInTheDocument();
    } finally {
      container.remove();
    }
    expect(hooks.report).toHaveBeenLastCalledWith(
      expect.objectContaining({
        from: "2026-03-09T04:00:00.000Z",
        to: "2026-03-16T04:00:00.000Z",
      }),
    );
  });

  it("uses shared parameters before saved settings and discards missing filter IDs in queries", () => {
    localStorage.setItem(storage, "group=member&sort=name&from=2026-01-01&to=2026-01-02");
    show(workspace, reportUrl + "&direction=missing&exclude=missing");
    expect(select("Group by")).toHaveValue("project");
    expect(screen.getByLabelText("From")).toHaveValue("2026-03-08");
    expect(hooks.report).toHaveBeenLastCalledWith({
      workspaceId: "family",
      members: ["ana"],
      from: "2026-03-08T05:00:00.000Z",
      to: "2026-03-10T04:00:00.000Z",
      group: "project",
      filters: {
        time_zone: "America/New_York",
        exclude_project_ids: [],
        include_no_project: true,
        unplanned_only: false,
        needs_review_only: false,
      },
    });
  });

  it("limits people to the chosen team and resets the previous team member", () => {
    show();
    fireEvent.change(select("Scope"), { target: { value: "team" } });
    const team = select("Team");
    const member = select("Member");
    expect(team).toHaveValue("garden");
    expect(within(team).queryByText("Archive")).not.toBeInTheDocument();
    expect(within(member).queryByText("Planner")).not.toBeInTheDocument();
    expect(within(member).queryByText("Ana")).not.toBeInTheDocument();
    fireEvent.change(member, { target: { value: "ben" } });
    fireEvent.change(team, { target: { value: "house" } });
    expect(member).toHaveValue("");
    fireEvent.change(member, { target: { value: "ana" } });

    expect(hooks.report).toHaveBeenLastCalledWith(
      expect.objectContaining({
        members: ["ana"],
        filters: expect.objectContaining({ team_ids: ["house"] }),
      }),
    );
  });

  it("applies filters to the team query and preserves them in the shared link", async () => {
    const { user } = show(
      workspace,
      reportUrl + "&scope=team&team=house&member=ana&direction=missing&exclude=missing",
    );
    fireEvent.click(screen.getByText("Filters · 2"));
    expect(within(select("Direction")).queryByText("Summer")).not.toBeInTheDocument();
    fireEvent.change(select("Direction"), { target: { value: "spring" } });
    fireEvent.change(select("Recorded by"), { target: { value: "manual" } });
    fireEvent.click(screen.getByLabelText("Only unplanned"));
    fireEvent.click(screen.getByLabelText("Only needs review"));
    fireEvent.click(screen.getByLabelText("Include time without a project"));
    fireEvent.click(screen.getByLabelText("Apple trees"));
    fireEvent.click(screen.getByLabelText("Zinnias"));
    fireEvent.click(screen.getByLabelText("Apple trees"));
    expect(hooks.report).toHaveBeenLastCalledWith(
      expect.objectContaining({
        members: ["ana"],
        filters: {
          time_zone: "America/New_York",
          team_ids: ["house"],
          direction_ids: ["spring"],
          exclude_project_ids: ["z"],
          include_no_project: false,
          sources: ["manual"],
          unplanned_only: true,
          needs_review_only: true,
        },
      }),
    );

    const write = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue(undefined);
    expect(screen.queryByRole("textbox", { name: "Copy report link" })).not.toBeInTheDocument();
    await user.click(button("Copy report link"));
    expect(await screen.findByRole("status")).toHaveTextContent("Report link copied.");
    expect(screen.queryByRole("textbox", { name: "Copy report link" })).not.toBeInTheDocument();
    const shared = new URL(write.mock.calls[0][0]);
    expect(shared.pathname).toBe("/time");
    expect(shared.searchParams.get("member")).toBe("ana");
    expect(shared.searchParams.getAll("exclude")).toEqual(["missing", "z"]);
    expect(shared.searchParams.get("without_empty")).toBe("1");
    expect(localStorage.getItem(storage)).toBe(shared.search.slice(1));
  });

  it("restores local dates, pauses invalid requests and exposes a link when copying fails", async () => {
    localStorage.setItem(storage, "group=task&from=2026-02-01&to=2026-02-15");
    const { user } = show(workspace, "/time");
    const heading = screen.getByRole("heading", { name: "Reports" });
    const dateRange = () =>
      [...heading.closest("header")!.querySelectorAll("time")].map((date) => date.dateTime);
    expect(select("Period")).toHaveValue("custom");
    expect(select("Group by")).toHaveValue("task");
    expect(dateRange()).toEqual(["2026-02-01", "2026-02-15"]);
    fireEvent.change(screen.getByLabelText("From"), { target: { value: "2026-02-16" } });
    expect(screen.getByRole("alert")).toHaveTextContent("Choose a start and end date");
    expect(dateRange()).toEqual([]);
    expect(button("Copy report link")).toBeDisabled();
    expect(hooks.report).toHaveBeenLastCalledWith(undefined);
    expect(new URLSearchParams(localStorage.getItem(storage) ?? "").get("from")).toBe("2026-02-01");

    fireEvent.change(select("Period"), { target: { value: "last_7" } });
    expect(screen.queryByLabelText("From")).not.toBeInTheDocument();
    expect(hooks.report).toHaveBeenLastCalledWith(
      expect.objectContaining({ from: "2026-03-03T05:00:00.000Z", to: "2026-03-10T04:00:00.000Z" }),
    );
    fireEvent.change(select("Period"), { target: { value: "custom" } });
    expect(screen.getByLabelText("From")).toHaveValue("2026-03-03");
    expect(screen.getByLabelText("Through")).toHaveValue("2026-03-09");
    expect(dateRange()).toEqual(["2026-03-03", "2026-03-09"]);
    vi.spyOn(navigator.clipboard, "writeText").mockRejectedValue(new Error("denied"));
    await user.click(button("Copy report link"));
    const link = await screen.findByRole("textbox", { name: "Copy report link" });
    fireEvent.focus(link);
    const input = link as HTMLInputElement;
    expect([input.selectionStart, input.selectionEnd]).toEqual([0, input.value.length]);
    expect(link).toHaveValue(
      window.location.origin +
        "/time?section=reports&from=2026-03-03&to=2026-03-09&group=task&sort=desc&scope=me",
    );
    expect(link).toHaveAttribute("readonly");
  });

  it("keeps reports disabled and blocks team scope for a workspace without teams", () => {
    const noTeams = {
      ...workspace,
      teams: [],
      settings: { ...workspace.settings, default_team_id: null },
    };
    const disabled = show({
      ...noTeams,
      settings: { ...noTeams.settings, show_time_tracking: false },
    });
    expect(
      screen.getByText("Time tracking is hidden. You can show it in your profile."),
    ).toBeVisible();
    expect(hooks.report).toHaveBeenLastCalledWith(undefined);
    disabled.unmount();
    show(noTeams);
    fireEvent.change(select("Scope"), { target: { value: "team" } });
    expect(select("Team")).toHaveDisplayValue("Choose a team");
    expect(screen.getByRole("alert")).toHaveTextContent("Choose an available team or member.");
    expect(hooks.report).toHaveBeenLastCalledWith(undefined);
  });

  it("retries the failing source and shows the empty report only once it loads", () => {
    const retryCatalog = vi.fn(() =>
      hooks.catalog.mockReturnValue({ data: { projects: [], directions: [] } }),
    );
    const retryReport = vi.fn(() => hooks.report.mockReturnValue({ data: empty }));
    hooks.catalog.mockReturnValue({ isError: true, refetch: retryCatalog });
    hooks.report.mockReturnValue({});
    const { rerender } = show(workspace, reportUrl + "&exclude=a");
    const refresh = () =>
      rerender(
        <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
          <TimeReports data={workspace} />
        </NextIntlClientProvider>,
      );
    expect(screen.getByRole("alert")).toHaveTextContent("Could not load time records.");
    expect(hooks.report).toHaveBeenLastCalledWith(undefined);
    fireEvent.click(button("Retry"));
    expect(retryReport).not.toHaveBeenCalled();
    hooks.report.mockReturnValue({ isPending: true });
    refresh();
    expect(screen.getByRole("status")).toHaveTextContent("Loading");
    hooks.report.mockReturnValue({ isError: true, refetch: retryReport });
    refresh();
    fireEvent.click(button("Retry"));
    refresh();
    expect(screen.getByText("No time recorded for this period.")).toBeVisible();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(retryCatalog).toHaveBeenCalledOnce();
  });

  it("shows group totals with overlap information and supports the three sort orders", () => {
    show();
    expect(screen.getByText("Parallel work counted once in the total:")).toHaveTextContent(
      "30 min",
    );
    expect(screen.getByText("Sum across tasks:")).toHaveTextContent("2:00");
    expect(screen.getByText("Timer running")).toBeVisible();
    expect(within(screen.getByRole("table")).getByRole("cell", { name: "67%" })).toBeVisible();
    const titles = () =>
      within(screen.getByRole("table"))
        .getAllByRole("button")
        .map((row) => row.textContent);
    expect(titles()).toEqual(["Zinnias", "Apple trees", "No project"]);
    const firstProject = button("Zinnias");
    firstProject.focus();
    fireEvent.change(select("Sort by"), { target: { value: "asc" } });
    expect(titles()).toEqual(["No project", "Apple trees", "Zinnias"]);
    expect(button("Zinnias")).toBe(firstProject);
    expect(firstProject).toHaveFocus();
    fireEvent.change(select("Sort by"), { target: { value: "name" } });
    expect(titles()).toEqual(["Apple trees", "No project", "Zinnias"]);
  });

  it("opens unassigned project records within the report scope", () => {
    hooks.slices.mockReturnValue({
      data: [
        slice,
        {
          ...slice,
          project_id_snapshot: null,
          project_name_snapshot: null,
          task_title_snapshot: null,
          title: "Sharpen tools",
          session_id: "tools",
          interval_id: "tools-i",
        },
      ],
    });
    show();
    fireEvent.click(button("No project"));
    const unassigned = within(screen.getByRole("dialog", { name: "No project" }));
    expect(unassigned.queryByText("Prune trees")).not.toBeInTheDocument();
    expect(unassigned.getByText("Sharpen tools")).toBeVisible();
    expect(hooks.slices).toHaveBeenLastCalledWith(
      expect.objectContaining({
        members: ["ana"],
        group: "project",
        from: "2026-03-08T05:00:00.000Z",
        to: "2026-03-10T04:00:00.000Z",
      }),
      0,
      50,
    );
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(button("No project")).toBeVisible();
  });

  it("opens a project's records and preserves the report's filters and local times", () => {
    hooks.slices.mockReturnValue({ data: [slice] });
    show(workspace, reportUrl + "&scope=team&team=house&member=ana&direction=spring&source=manual");
    fireEvent.click(button("Apple trees"));
    const projects = within(screen.getByRole("dialog", { name: "Apple trees" }));
    fireEvent.click(projects.getByText("Prune trees"));
    expect(projects.getByText("Before breakfast")).toBeVisible();
    expect(projects.getByText("Manual · House · Apple trees · Needs review")).toBeVisible();
    expect(projects.getByText(/1:30 AM–3:15 AM/)).toBeVisible();
    expect(hooks.slices).toHaveBeenLastCalledWith(
      expect.objectContaining({
        members: ["ana"],
        group: "project",
        from: "2026-03-08T05:00:00.000Z",
        to: "2026-03-10T04:00:00.000Z",
        filters: expect.objectContaining({
          team_ids: ["house"],
          direction_ids: ["spring"],
          sources: ["manual"],
          project_ids: ["a"],
          include_no_project: false,
        }),
      }),
      0,
      50,
    );
  });

  it("opens the chart day alone across a daylight-saving boundary and keeps report filters", () => {
    hooks.slices.mockReturnValue({ data: [slice] });
    show(workspace, reportUrl + "&scope=team&team=house&member=ana&direction=spring&source=manual");
    fireEvent.click(button(/Mar 8 · 2700 sec/));
    const records = within(screen.getByRole("dialog", { name: "Time records" }));
    expect(records.getByText("Prune trees")).toBeVisible();
    expect(hooks.slices).toHaveBeenLastCalledWith(
      expect.objectContaining({
        workspaceId: "family",
        members: ["ana"],
        group: "project",
        from: "2026-03-08T05:00:00.000Z",
        to: "2026-03-09T04:00:00.000Z",
        filters: expect.objectContaining({
          team_ids: ["house"],
          direction_ids: ["spring"],
          sources: ["manual"],
          include_no_project: true,
        }),
      }),
      0,
      50,
    );
  });

  it("navigates History in local weeks and opens the real entry form for the active day", async () => {
    show(
      workspace,
      reportUrl +
        "&group=member&scope=team&team=house&member=ana&direction=spring&source=manual&exclude=z",
    );
    fireEvent.click(button("History"));
    expect(select("Group by")).toHaveValue("task");
    expect(screen.queryByRole("option", { name: "Members" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Export" })).not.toBeInTheDocument();
    expect(screen.getByLabelText("Day")).toHaveValue("2026-03-09");
    fireEvent.click(button("Previous week"));
    expect(screen.getByLabelText("Day")).toHaveValue("2026-03-02");
    fireEvent.click(button(/Mar 8 · 2700 sec/));
    expect(button(/Mar 8 · 2700 sec/)).toHaveAttribute("aria-current", "date");
    expect(hooks.slices).toHaveBeenLastCalledWith(
      expect.objectContaining({
        workspaceId: "family",
        members: ["ana"],
        group: "task",
        from: "2026-03-08T05:00:00.000Z",
        to: "2026-03-09T04:00:00.000Z",
        filters: expect.objectContaining({
          team_ids: ["house"],
          direction_ids: ["spring"],
          exclude_project_ids: ["z"],
          sources: ["manual"],
        }),
      }),
      0,
      50,
    );
    let records = screen.getByRole("region", { name: "Time records" });
    fireEvent.click(within(records).getByRole("button", { name: "Add time" }));
    const entry = within(screen.getByRole("dialog", { name: "Add time" }));
    expect(entry.getByLabelText("Date")).toHaveValue("2026-03-08");
    fireEvent.click(entry.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(hooks.create).toHaveBeenLastCalledWith({
      requestId: expect.any(String),
      fields: { start_at: "2026-03-08T13:00:00.000Z", end_at: "2026-03-08T14:00:00.000Z" },
    });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    fireEvent.click(button("Next week"));
    expect(screen.getByLabelText("Day")).toHaveValue("2026-03-15");
    fireEvent.change(screen.getByLabelText("Day"), { target: { value: "" } });
    expect(screen.getByLabelText("Day")).toHaveValue("2026-03-15");
    fireEvent.change(screen.getByLabelText("Day"), { target: { value: "2026-02-02" } });
    expect(screen.getByLabelText("Day")).toHaveValue("2026-02-02");
    fireEvent.click(button("Today"));
    expect(screen.getByLabelText("Day")).toHaveValue("2026-03-09");
    records = screen.getByRole("region", { name: "Time records" });
    expect(within(records).getByText("No time records for these filters.")).toBeVisible();
  });

  it("keeps another member's records read-only and navigates to the short final page", async () => {
    const rows = Array.from(
      { length: 50 },
      (_, index): WorkSlice => ({
        ...slice,
        interval_id: `interval-${index}`,
        project_id_snapshot: "z",
        task_title_snapshot: null,
        title: null,
        note: null,
        member_id: "ben",
        needs_review: false,
        duration_seconds: index === 0 ? 20 : 60,
      }),
    );
    let pending = true;
    const retry = vi.fn(() => hooks.slices.mockImplementation(pageOfRecords));
    function pageOfRecords(_input: unknown, page: number) {
      return page === 0
        ? { data: rows }
        : pending
          ? { isPending: true, isFetching: true }
          : {
              data: [
                {
                  ...slice,
                  session_id: "final",
                  title: "Final record",
                  task_title_snapshot: null,
                  is_running: true,
                },
              ],
            };
    }
    hooks.slices.mockReturnValue({ isError: true, refetch: retry });
    const data = { ...workspace, me: { ...me, role: "guest" as const } };
    const { user, rerender } = show(data);
    expect(screen.queryByRole("button", { name: "Export" })).not.toBeInTheDocument();
    fireEvent.click(button("History"));
    let records = within(screen.getByRole("region", { name: "Time records" }));
    expect(records.getByRole("alert")).toHaveTextContent("Could not load time records.");
    expect(records.queryByRole("button", { name: "Next page" })).not.toBeInTheDocument();
    expect(records.queryByRole("button", { name: "Add time" })).not.toBeInTheDocument();
    await user.click(records.getByRole("button", { name: "Retry" }));
    rerender(
      <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
        <TimeReports data={data} />
      </NextIntlClientProvider>,
    );
    records = within(screen.getByRole("region", { name: "Time records" }));
    expect(records.getByRole("button", { name: "Previous page" })).toBeDisabled();
    await user.click(records.getByText("No task"));
    expect(records.getByText("<1 min")).toBeVisible();
    expect(records.getByText("<1 min").closest("li")?.querySelector("p:empty")).toBeNull();
    expect(records.queryByRole("button", { name: "Time record actions" })).not.toBeInTheDocument();
    await user.click(records.getByRole("button", { name: "Next page" }));
    expect(records.getByText("Page 2")).toBeVisible();
    expect(records.getByRole("status")).toBeVisible();
    expect(records.getByRole("button", { name: "Previous page" })).toBeDisabled();
    expect(records.getByRole("button", { name: "Next page" })).toBeDisabled();
    pending = false;
    rerender(
      <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
        <TimeReports data={data} />
      </NextIntlClientProvider>,
    );
    expect(records.queryByRole("status")).toBeNull();
    expect(records.getByRole("button", { name: "Next page" })).toBeDisabled();
    await user.click(records.getByText("Final record"));
    expect(records.getByText(/Timer running/)).toBeVisible();
    expect(records.queryByRole("button", { name: "Time record actions" })).not.toBeInTheDocument();
    await user.click(records.getByRole("button", { name: "Previous page" }));
    expect(records.getByText("Page 1")).toBeVisible();
    expect(records.queryByText("Final record")).not.toBeInTheDocument();
  });
});

async function chooseExport(user: ReturnType<typeof userEvent.setup>, name: string) {
  await user.click(button("Export"));
  await user.click(await screen.findByRole("menuitem", { name }));
}

describe("Time report export", () => {
  it.each([
    [
      "CSV · Records",
      "records",
      2,
      '"Prune trees";"2026-03-08 01:30:00";"2026-03-08 03:15:00";"0:45"',
    ],
    ["CSV · Daily summary", "summary", 1, '"Prune trees";"";"";"0:45"'],
  ])("downloads %s after auditing the actual row count", async (menu, mode, count, record) => {
    hooks.exportSlices.mockResolvedValue([
      slice,
      { ...slice, interval_id: "parallel", is_parallel: true },
    ]);
    const createUrl = vi.fn((_blob: Blob) => "blob:report");
    const revokeUrl = vi.fn();
    vi.stubGlobal(
      "URL",
      Object.assign(class ReportUrl extends URL {}, {
        createObjectURL: createUrl,
        revokeObjectURL: revokeUrl,
      }),
    );
    const download = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    const { user } = show();
    await chooseExport(user, menu);
    await waitFor(() => expect(download).toHaveBeenCalledOnce());
    expect((download.mock.contexts[0] as HTMLAnchorElement).download).toBe(
      `orbit-time-${mode}-2026-03-08-2026-03-09.csv`,
    );
    expect(hooks.audit).toHaveBeenLastCalledWith({
      input: expect.objectContaining({ members: ["ana"] }),
      format: "csv",
      rowCount: count,
    });
    expect(createUrl.mock.calls[0][0].type).toBe("text/csv;charset=utf-8");
    const csv = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = reject;
      reader.readAsText(createUrl.mock.calls[0][0]);
    });
    const [, first, ...body] = csv.trimEnd().split("\r\n");
    expect(first).toContain(record);
    expect(first).toContain('"Ana"');
    expect(body.at(-1)).toContain('"Total worked time (overlaps counted once)";"";"";"1:30"');
    await waitFor(() => expect(revokeUrl).toHaveBeenCalledWith("blob:report"), { timeout: 2_000 });
  });

  it("prints the audited rows and removes the printable report after printing", async () => {
    hooks.exportSlices.mockResolvedValue([
      slice,
      {
        ...slice,
        interval_id: "later",
        member_id: "unknown",
        task_title_snapshot: null,
        title: null,
      },
    ]);
    const print = vi.spyOn(window, "print").mockImplementation(() => {});
    const { user } = show(
      workspace,
      reportUrl +
        "&scope=team&team=house&member=ana&direction=spring&exclude=z&source=manual&unplanned=1&review=1&without_empty=1",
    );
    await chooseExport(user, "Print or save as PDF");
    await waitFor(() => expect(print).toHaveBeenCalledOnce());
    const article = within(screen.getByRole("article", { hidden: true }));
    expect(article.getByText("House · Ana · America/New_York")).toBeInTheDocument();
    expect(
      article.getByText(
        "Manual · Only unplanned · Only needs review · Exclude time without a project · Spring · Excluded: Zinnias",
      ),
    ).toBeInTheDocument();
    expect(article.getByText("No task")).toBeInTheDocument();
    expect(article.getAllByText(/1:30 AM–3:15 AM/)).toHaveLength(2);
    expect(hooks.audit).toHaveBeenLastCalledWith({
      input: expect.objectContaining({ members: ["ana"] }),
      format: "pdf",
      rowCount: 2,
    });
    fireEvent(window, new Event("afterprint"));
    expect(screen.queryByRole("article", { hidden: true })).not.toBeInTheDocument();
  });

  it("prints only active, available filters and resolves the chosen direction by ID", async () => {
    hooks.catalog.mockReturnValue({
      data: {
        ...catalog,
        directions: [{ id: "autumn", name: "Autumn", deleted_at: null }, ...catalog.directions],
      },
    });
    hooks.exportSlices.mockResolvedValue([]);
    vi.spyOn(window, "requestAnimationFrame").mockReturnValue(128);
    show(workspace, reportUrl + "&direction=spring&exclude=missing&exclude=z");
    fireEvent.keyDown(button("Export"), { key: "Enter" });
    await act(async () =>
      fireEvent.click(screen.getByRole("menuitem", { name: "Print or save as PDF" })),
    );

    const article = within(screen.getByRole("article", { hidden: true }));
    expect(article.getByText("Spring · Excluded: Zinnias", { exact: true })).toBeInTheDocument();
    expect(hooks.audit).toHaveBeenLastCalledWith({
      input: expect.objectContaining({
        filters: expect.objectContaining({
          direction_ids: ["spring"],
          exclude_project_ids: ["z"],
        }),
      }),
      format: "pdf",
      rowCount: 0,
    });
    fireEvent(window, new Event("afterprint"));
    expect(screen.queryByRole("article", { hidden: true })).not.toBeInTheDocument();
  });

  it("distinguishes export limits from failed auditing and allows retry", async () => {
    hooks.exportSlices.mockRejectedValueOnce(new TimeExportLimit());
    hooks.audit.mockRejectedValueOnce(new Error("audit unavailable"));
    const { user } = show();
    await chooseExport(user, "CSV · Records");
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "The report has more than 50,000 records.",
    );
    expect(hooks.audit).not.toHaveBeenCalled();
    await chooseExport(user, "Print or save as PDF");
    expect(await screen.findByRole("alert")).toHaveTextContent("Could not export this report.");
    expect(screen.queryByRole("article", { hidden: true })).not.toBeInTheDocument();
    expect(button("Export")).toBeEnabled();
  });
});

describe("Time report export boundaries", () => {
  function showExport(scope: "me" | "workspace" | "team" = "me", data = workspace) {
    const options = readReportOptions(new URLSearchParams({ scope, team: "house" }));
    const period = { from: "2026-03-08", to: "2026-03-09" };
    const zone = "America/New_York";
    const input = reportQuery(workspace, period, zone, options);
    if (!input) throw new Error("Missing export fixture input");
    return render(
      <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
        <TimeReportExport
          data={data}
          input={input}
          period={period}
          options={options}
          report={report}
          zone={zone}
          filterLabels={[]}
        />
      </NextIntlClientProvider>,
    );
  }

  function selectFormat(name: string) {
    fireEvent.keyDown(button("Export"), { key: "Enter" });
    fireEvent.click(screen.getByRole("menuitem", { name }));
  }

  function watchPrint() {
    vi.useFakeTimers({ toFake: ["requestAnimationFrame", "cancelAnimationFrame"] });
    const listen = vi.spyOn(window, "addEventListener");
    const print = vi.spyOn(window, "print").mockImplementation(() => {});
    async function runPrintFrame() {
      // The portal is mounted before the passive effect queues the print frame.
      await waitFor(() =>
        expect(listen).toHaveBeenCalledWith("afterprint", expect.any(Function), { once: true }),
      );
      act(() => {
        vi.advanceTimersToNextFrame();
      });
      expect(print).toHaveBeenCalledOnce();
    }
    return { print, runPrintFrame };
  }

  it("waits for the audit before printing an empty workspace report", async () => {
    const audit = Promise.withResolvers<void>();
    hooks.exportSlices.mockResolvedValue([]);
    hooks.audit.mockReturnValueOnce(audit.promise);
    const { print, runPrintFrame } = watchPrint();
    showExport("workspace");
    act(() => {
      vi.advanceTimersToNextFrame();
    });
    expect(print).not.toHaveBeenCalled();
    selectFormat("Print or save as PDF");
    await waitFor(() => expect(hooks.audit).toHaveBeenCalledOnce());
    const trigger = button("Preparing…");
    expect(trigger).toBeDisabled();
    fireEvent.click(trigger);
    expect(screen.queryByRole("menuitem")).not.toBeInTheDocument();
    expect(hooks.exportSlices).toHaveBeenCalledOnce();
    expect(print).not.toHaveBeenCalled();
    expect(screen.queryByRole("article", { hidden: true })).not.toBeInTheDocument();
    expect(hooks.audit).toHaveBeenLastCalledWith({
      input: expect.objectContaining({ members: [] }),
      format: "pdf",
      rowCount: 0,
    });
    await act(async () => audit.resolve());
    await screen.findByRole("article", { hidden: true });
    expect(print).not.toHaveBeenCalled();
    await runPrintFrame();
    const article = within(screen.getByRole("article", { hidden: true }));
    expect(article.getByText("All teams · America/New_York")).toBeInTheDocument();
    expect(article.getByText("No time records for these filters.")).toBeInTheDocument();
    expect(button("Export")).toBeEnabled();
    fireEvent(window, new Event("afterprint"));
    expect(screen.queryByRole("article", { hidden: true })).not.toBeInTheDocument();
  });

  it("cancels the queued print and unregisters its callback if the report is closed", async () => {
    hooks.exportSlices.mockResolvedValue([]);
    const { unmount } = showExport();
    const listen = vi.spyOn(window, "addEventListener");
    const release = vi.spyOn(window, "removeEventListener");
    const frame = vi.spyOn(window, "requestAnimationFrame").mockReturnValue(128);
    const cancel = vi.spyOn(window, "cancelAnimationFrame");
    selectFormat("Print or save as PDF");
    await waitFor(() =>
      expect(listen).toHaveBeenCalledWith("afterprint", expect.any(Function), { once: true }),
    );
    const callback = listen.mock.calls.find(([event]) => event === "afterprint")?.[1];
    expect(frame).toHaveBeenCalled();
    const article = screen.getByRole("article", { hidden: true });
    unmount();
    expect(article).not.toBeInTheDocument();
    expect(release).toHaveBeenCalledWith("afterprint", callback);
    expect(cancel).toHaveBeenCalledWith(128);
  });

  it("prevents a CSV download if its audit is rejected and releases the export control", async () => {
    const audit = Promise.withResolvers<void>();
    hooks.audit.mockReturnValueOnce(audit.promise);
    const download = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    showExport();
    selectFormat("CSV · Records");
    await waitFor(() => expect(hooks.audit).toHaveBeenCalledOnce());
    expect(button("Preparing…")).toBeDisabled();
    expect(download).not.toHaveBeenCalled();
    await act(async () => audit.reject(new Error("audit unavailable")));
    expect(screen.getByRole("alert")).toHaveTextContent("Could not export this report.");
    expect(download).not.toHaveBeenCalled();
    expect(button("Export")).toBeEnabled();
  });

  it("does not print an unrelated name if the requested team is missing from the directory", async () => {
    hooks.exportSlices.mockResolvedValue([]);
    const { runPrintFrame } = watchPrint();
    showExport("team", { ...workspace, teams: workspace.teams.slice(0, 1) });
    selectFormat("Print or save as PDF");
    const article = await screen.findByRole("article", { hidden: true });
    await runPrintFrame();
    expect(within(article).getByText("America/New_York")).toBeInTheDocument();
    expect(hooks.audit).toHaveBeenCalledWith(
      expect.objectContaining({
        input: expect.objectContaining({
          filters: expect.objectContaining({ team_ids: ["house"] }),
        }),
      }),
    );
    fireEvent(window, new Event("afterprint"));
  });

  it("prints personal scope with a fallback record title and the interval's own time zone", async () => {
    hooks.exportSlices.mockResolvedValue([
      {
        ...slice,
        task_title_snapshot: null,
        title: "Manual breakfast",
        tz: "UTC",
        project_name_snapshot: null,
        note: "Before school",
      },
    ]);
    const { print, runPrintFrame } = watchPrint();
    showExport();
    selectFormat("Print or save as PDF");
    await screen.findByRole("article", { hidden: true });
    expect(print).not.toHaveBeenCalled();
    await runPrintFrame();
    const article = within(screen.getByRole("article", { hidden: true }));
    expect(article.getByText("Ana · America/New_York")).toBeInTheDocument();
    expect(article.getByText("Manual breakfast")).toBeInTheDocument();
    expect(article.getByText("Mar 8, 2026", { selector: "td time" })).toBeInTheDocument();
    expect(article.getByText("Ana", { selector: "td" })).toBeInTheDocument();
    const header = article.getByText("Ana · America/New_York").closest("header");
    expect(header?.querySelectorAll("p")).toHaveLength(2);
    expect(article.getByText("Before school")).toBeInTheDocument();
    expect(article.getByText("6:30 AM–7:15 AM")).toBeInTheDocument();
    fireEvent(window, new Event("afterprint"));
    expect(screen.queryByRole("article", { hidden: true })).not.toBeInTheDocument();
  });
});

describe("Report views", () => {
  const period = { from: "2026-03-08", to: "2026-03-09" };

  it("uses the first eligible team and keeps fixed report dates when switching through History", () => {
    const data = {
      ...workspace,
      settings: { ...workspace.settings, default_team_id: null },
    };
    show(data, reportUrl + "&group=team");
    fireEvent.change(select("Scope"), { target: { value: "team" } });
    expect(select("Team")).toHaveDisplayValue("Garden");
    fireEvent.click(button("Reports"));
    expect(select("Group by")).toHaveValue("team");
    fireEvent.click(button("History"));
    expect(button("History")).toHaveAttribute("aria-pressed", "true");
    expect(screen.queryByLabelText("Period")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("From")).not.toBeInTheDocument();
    expect(select("Group by")).toHaveValue("task");
    fireEvent.change(select("Group by"), { target: { value: "direction" } });
    fireEvent.click(button("History"));
    expect(select("Group by")).toHaveValue("direction");
    fireEvent.click(button("Reports"));
    expect(button("Reports")).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByLabelText("From")).toHaveValue(period.from);
    expect(screen.getByLabelText("Through")).toHaveValue(period.to);
    expect(select("Group by")).toHaveValue("direction");
  });

  it("shows a rounded average and only displays relevant time summary notices", () => {
    const { rerender } = render(
      <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
        <ReportSummary report={empty} />
      </NextIntlClientProvider>,
    );
    expect(screen.getByText("Per active day").nextElementSibling).toHaveTextContent("0");
    expect(screen.queryByText("Timer running")).not.toBeInTheDocument();
    expect(screen.queryByText(/Parallel work counted/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Sum across tasks/)).not.toBeInTheDocument();
    rerender(
      <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
        <ReportSummary report={{ ...report, total_seconds: 5401 }} />
      </NextIntlClientProvider>,
    );
    expect(screen.getByText("Manual ·")).toHaveTextContent("45 min");
    expect(screen.getByText("Timer ·")).toHaveTextContent("1:14");
    expect(screen.getByText("From plan ·")).toHaveTextContent("1 min");
    const average = screen.getByText("Per active day").nextElementSibling;
    expect(average?.querySelector("[title]")).toHaveAttribute("title", "2701 sec");
    expect(screen.getByText("Timer running")).toBeVisible();
    expect(screen.getByText(/Parallel work counted/)).toBeVisible();
    expect(screen.getByText(/Sum across tasks/)).toBeVisible();
  });

  it("renders a zero-time chart and sorted table without drilldown controls", () => {
    const options = readReportOptions(new URLSearchParams());
    const tiedReport: WorkReport = {
      ...empty,
      rows: [
        { group_id: "z", title: "Greenhouse", seconds: 0, source_seconds: { ...zero, manual: 60 } },
        { group_id: "a", title: "Greenhouse", seconds: 0, source_seconds: { ...zero, timer: 60 } },
      ],
    };
    render(
      <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
        <ReportChart period={period} report={empty} />
        <ReportTable options={options} report={tiedReport} />
      </NextIntlClientProvider>,
    );
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
    expect(screen.getByTitle("Mar 8 · 0 sec")).toBeVisible();
    expect(screen.getByTitle("Mar 9 · 0 sec")).toBeVisible();
    const [first, second] = screen.getAllByRole("rowheader");
    expect(first).toHaveTextContent("Timer");
    expect(first).not.toHaveTextContent("Manual");
    expect(second).toHaveTextContent("Manual");
    expect(screen.getAllByRole("cell").filter((cell) => cell.textContent === "0%")).toHaveLength(2);
  });
});

it("scales daily bars to the maximum and marks only the selected day", () => {
  const days = [
    { day: "2026-03-08", seconds: 900 },
    { day: "2026-03-09", seconds: 3600 },
  ];
  const open = vi.fn();
  render(
    <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
      <ReportChart
        period={{ from: days[0].day, to: days[1].day }}
        report={{ ...report, days }}
        active={days[0].day}
        onOpen={open}
      />
    </NextIntlClientProvider>,
  );
  const first = button("Mar 8 · 900 sec");
  const second = button("Mar 9 · 3600 sec");
  expect(first).toHaveAttribute("aria-current", "date");
  expect(second).not.toHaveAttribute("aria-current");
  expect(first.querySelector("span > span")).toHaveStyle({ height: "25%" });
  expect(second.querySelector("span > span")).toHaveStyle({ height: "100%" });
  fireEvent.click(first);
  expect(open).toHaveBeenCalledExactlyOnceWith({
    from: days[0].day,
    to: days[0].day,
    seconds: 900,
  });
});

it("breaks descending ties by name and disambiguates equal names by group ID", () => {
  const rows = [
    { group_id: "z", title: "Garden", seconds: 900, source_seconds: { ...zero, timer: 900 } },
    { group_id: "a", title: "Garden", seconds: 900, source_seconds: { ...zero, manual: 900 } },
    { group_id: null, title: "Garden", seconds: 900, source_seconds: { ...zero, from_plan: 900 } },
    { group_id: "third", title: "Apple", seconds: 900, source_seconds: { ...zero, timer: 900 } },
  ];
  render(
    <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
      <ReportTable
        report={{ ...report, rows }}
        options={readReportOptions(new URLSearchParams())}
      />
    </NextIntlClientProvider>,
  );
  const headers = screen.getAllByRole("rowheader");
  expect(headers[0]).toHaveTextContent("Apple");
  expect(headers[1]).toHaveTextContent("From plan");
  expect(headers[2]).toHaveTextContent("Manual");
  expect(headers[3]).toHaveTextContent("Timer");
});

it("retains dates and filter choices across scope changes and counts only active filters", () => {
  const period = { from: "2026-03-08", to: "2026-03-09" };
  const onPeriod = vi.fn();
  const onOptions = vi.fn();
  const base = readReportOptions(new URLSearchParams());
  const text = messages.time.reports;
  function element(options = base, history = false, data = workspace) {
    return (
      <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
        <TimeReportFilters
          data={data}
          period={period}
          preset="custom"
          options={options}
          history={history}
          onPeriod={onPeriod}
          onPreset={vi.fn()}
          onOptions={onOptions}
        />
      </NextIntlClientProvider>
    );
  }
  const view = render(element());
  expect(screen.getByText(text.filters)).toBeInTheDocument();
  expect(screen.queryByLabelText(text.team)).toBeNull();
  expect(screen.queryByLabelText(text.member)).toBeNull();
  expect(
    within(screen.getByLabelText(text.direction)).getAllByRole("option", { hidden: true }),
  ).toHaveLength(1);
  fireEvent.change(screen.getByLabelText(text.to), { target: { value: "2026-04-04" } });
  expect(onPeriod).toHaveBeenCalledWith({ ...period, to: "2026-04-04" });
  fireEvent.change(select(text.group), { target: { value: "task" } });
  expect(onOptions).toHaveBeenLastCalledWith({ ...base, group: "task" });
  const filtered = {
    ...base,
    direction: "spring",
    source: "timer" as const,
    unplanned: true,
    review: true,
    noProject: false,
    excluded: ["z", "a"],
    team: "house",
  };
  view.rerender(element(filtered, true));
  expect(screen.getByText(text.filters + " · 7")).toBeInTheDocument();
  expect(within(select(text.group)).queryByRole("option", { name: text.groups.member })).toBeNull();
  expect(within(select(text.group)).queryByRole("option", { name: text.groups.team })).toBeNull();
  fireEvent.change(select(text.scope), { target: { value: "team" } });
  expect(onOptions).toHaveBeenLastCalledWith({ ...filtered, scope: "team", team: "house" });
  view.rerender(element({ ...base, scope: "workspace", team: "garden", member: "ben" }));
  expect(within(select(text.member)).getByText("Ana")).toBeInTheDocument();
  fireEvent.change(select(text.scope), { target: { value: "me" } });
  expect(onOptions).toHaveBeenLastCalledWith(base);
  view.rerender(
    element(base, false, {
      ...workspace,
      settings: { ...workspace.settings, default_team_id: "house" },
    }),
  );
  fireEvent.change(select(text.scope), { target: { value: "team" } });
  expect(onOptions).toHaveBeenLastCalledWith({ ...base, scope: "team", team: "house" });
});
