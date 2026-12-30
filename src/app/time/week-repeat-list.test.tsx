import React, { useState } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { TimeRecurrenceSeries } from "@/hooks/use-time-recurrences";
import type { TimeWorkspace } from "@/hooks/use-time-workspace";
import messages from "@/messages/en.json";
import { WeekRepeatList } from "./week-repeat-list";
import { WeekRepeatEditor, type RepeatTarget } from "./week-repeat-editor";

const fetchDb = vi.hoisted(() => vi.fn<typeof fetch>());

vi.mock("@/lib/supabase", async () => {
  const { createClient } = await import("@supabase/supabase-js");
  const session = { user: { id: "user" }, access_token: "test-token" };
  const db = createClient("https://orbit.test", "public", {
    accessToken: async () => session.access_token,
    global: { fetch: fetchDb },
  });
  return {
    createClient: () => ({
      from: db.from.bind(db),
      rpc: db.rpc.bind(db),
      auth: {
        getSession: async () => ({ data: { session } }),
        onAuthStateChange: (listener: (event: string, value: typeof session) => void) => {
          listener("INITIAL_SESSION", session);
          return { data: { subscription: { unsubscribe: () => {} } } };
        },
      },
    }),
  };
});

const today = "2028-03-15";
const me = {
  id: "me",
  display_name: "Ana",
  handle: "ana",
  kind: "human",
  role: "member",
  status: "active",
  email: null,
};
const team = { id: "home", name: "Home", key: "HOME", color_index: 0, archived_at: null };
const workspace: TimeWorkspace = {
  workspace: {
    id: "w",
    name: "Home",
    mode: "family",
    time_zone: "UTC",
    team_creation_policy: "admins",
  },
  me,
  members: [me],
  teams: [team, { ...team, id: "old", name: "Former team", archived_at: today }],
  links: [
    { member_id: me.id, team_id: team.id, team_role: "member" },
    { member_id: me.id, team_id: "old", team_role: "member" },
  ],
  candidates: [],
  settings: {
    member_id: me.id,
    time_zone: null,
    default_team_id: "home",
    closed_on_top: false,
    show_time_tracking: false,
  },
};

function series(id: string, title: string, fields: Partial<TimeRecurrenceSeries> = {}) {
  return {
    id,
    title,
    revision: 3,
    team_id: team.id,
    member_id: me.id,
    time_zone: "UTC",
    kind: "meeting",
    time_mode: "date_only",
    preset: "weekly",
    frequency: "week",
    weekdays: [3],
    enabled: true,
    end_kind: "never",
    anchor_date: today,
    ...fields,
  } as TimeRecurrenceSeries;
}
type Fields = Record<string, unknown>;
type Request = { endpoint: string; fields: Fields };
type Options = {
  rows?: TimeRecurrenceSeries[];
  dates?: { series_id: string; plan_date: string; occurrence_date: string }[];
  respond?: (request: Request) => Response | undefined;
};

function backend({ rows = [], dates = [], respond }: Options = {}) {
  const requests: Request[] = [];
  const reads: Record<string, unknown> = {
    time_tasks: [],
    time_task_identifiers: [],
    time_workflow_states: [],
    time_teams: [{ id: team.id, estimate_unit: "minutes" }],
    time_projects: [
      { id: "home-project", name: "Household", status: "active" },
      { id: "finance", name: "Finances", status: "active" },
      { id: "removed", name: "Deleted project", deleted_at: today },
    ],
    time_directions: [
      { id: "maintain", name: "Maintenance", project_id: "home-project" },
      { id: "bills", name: "Bills", project_id: "finance" },
      { id: "closed", name: "Closed direction", project_id: "finance", closed_at: today },
      { id: "gone", name: "Deleted direction", project_id: "finance", deleted_at: today },
    ],
    time_project_teams: [],
    time_weekly_goals: [],
    time_plans: dates,
  };
  fetchDb.mockImplementation(async (input, init) => {
    const url = new URL(String(input));
    const endpoint = url.pathname.split("/").at(-1)!;
    const fields = JSON.parse(String(init?.body ?? "{}")) as Fields;
    const request = { endpoint, fields };
    requests.push(request);
    const response = respond?.(request);
    if (response) return response;
    const id = url.searchParams.get("id")?.replace("eq.", "");
    switch (endpoint) {
      case "time_recurrence_series":
        return Response.json(id ? rows.filter((row) => row.id === id) : rows);
      case "time_preview_series_action":
        return Response.json(
          fields.p_reset_exceptions
            ? { revision: 8, affected_count: 7, preserved_exceptions: 0 }
            : { revision: 7, affected_count: 5, preserved_exceptions: 2 },
        );
      default:
        if (endpoint in reads) return Response.json(reads[endpoint]);
        throw new Error(`Unexpected Supabase request: ${endpoint}`);
    }
  });
  return (endpoint: string) =>
    requests.filter((request) => request.endpoint === endpoint).map(({ fields }) => fields);
}

function show(target?: RepeatTarget) {
  function Host() {
    const [closed, setClosed] = useState(false);
    if (closed) return <p role="status">Back to week plan</p>;
    const onClose = () => setClosed(true);
    return target ? (
      <WeekRepeatEditor data={workspace} target={target} onClose={onClose} />
    ) : (
      <WeekRepeatList today={today} data={workspace} onClose={onClose} />
    );
  }
  const user = userEvent.setup();
  render(
    <QueryClientProvider client={new QueryClient()}>
      <NextIntlClientProvider locale="en" timeZone="UTC" messages={messages}>
        <Host />
      </NextIntlClientProvider>
    </QueryClientProvider>,
  );
  return user;
}

const button = (name: string) => screen.getByRole("button", { name });
const select = (name: string) => screen.getByRole("combobox", { name });
const failure = (code: string, status = 400) =>
  Response.json({ code, message: "Failed" }, { status });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(`${today}T01:00:00Z`));
});
afterEach(() => vi.useRealTimers());

it("creates a custom monthly task recurrence with a compatible direction and occurrence limit", async () => {
  const requests = backend({
    respond: ({ endpoint }) =>
      endpoint === "time_create_series" ? Response.json("created") : undefined,
  });
  const user = show();
  await user.click(await screen.findByRole("button", { name: "Create recurrence" }));
  const title = await screen.findByRole("textbox", { name: "Title" });
  await user.type(title, "  Reconcile bills  ");
  expect(
    within(select("Team"))
      .getAllByRole("option")
      .map((option) => option.textContent),
  ).toEqual(["Choose a team", "Home"]);
  const direction = select("Direction");
  expect(direction).toBeDisabled();
  await user.selectOptions(select("Project"), "home-project");
  await user.selectOptions(direction, "maintain");
  await user.selectOptions(select("Project"), "finance");
  expect(direction).toHaveValue("");
  expect(
    within(direction)
      .getAllByRole("option")
      .map((option) => option.textContent),
  ).toEqual(["No direction", "Bills"]);
  await user.selectOptions(direction, "bills");
  await user.selectOptions(select("Repeats"), "custom");
  const interval = screen.getByRole("spinbutton", { name: "Every" });
  await user.clear(interval);
  await user.type(interval, "2");
  await user.selectOptions(select("Unit"), "month");
  await user.selectOptions(select("Monthly rule"), "weekday_ordinal");
  await user.selectOptions(select("Week of the month"), "5");
  await user.selectOptions(select("Day of the week"), "5");
  await user.selectOptions(select("Ends"), "after");
  const count = screen.getByRole("spinbutton", { name: "Number of occurrences" });
  await user.clear(count);
  await user.type(count, "6");
  await user.type(screen.getByRole("spinbutton", { name: "Estimate in minutes" }), "55");
  await user.click(screen.getByText("Slot details", { exact: true }));
  await user.selectOptions(select("Priority"), "2");
  await user.selectOptions(select("Slot priority"), "3");
  await user.type(screen.getByRole("textbox", { name: "Notes" }), "  Check bank statement  ");
  await user.click(button("Create recurrence"));
  expect(await screen.findByRole("dialog", { name: "Recurrences" })).toBeVisible();
  expect(requests("time_create_series")).toEqual([
    {
      p_workspace_id: "w",
      p_request_id: expect.any(String),
      p_fields: {
        title: "Reconcile bills",
        kind: "task",
        team_id: team.id,
        project_id: "finance",
        direction_id: "bills",
        anchor_date: today,
        time_mode: "date_only",
        start_time: null,
        duration_minutes: null,
        estimate_minutes: 55,
        task_priority: 2,
        priority_override: 3,
        location: null,
        notes: "Check bank statement",
        preset: "custom",
        frequency: "month",
        interval: 2,
        weekdays: [5],
        monthly_pattern: "weekday_ordinal",
        month_ordinal: 5,
        end_kind: "after",
        end_date: null,
        end_count: 6,
      },
    },
  ]);
});

it("keeps at least one weekday selected and retries a failed timed meeting recurrence", async () => {
  let available = false;
  const requests = backend({
    respond: ({ endpoint }) =>
      endpoint === "time_create_series"
        ? available
          ? Response.json("created")
          : failure("503", 503)
        : undefined,
  });
  const user = show({ date: today });
  await user.type(await screen.findByRole("textbox", { name: "Title" }), "Team check-in");
  await user.selectOptions(select("Add"), "meeting");
  expect(screen.queryByRole("combobox", { name: "Direction" })).not.toBeInTheDocument();
  await user.click(button("Wednesday"));
  expect(button("Wednesday")).toHaveAttribute("aria-pressed", "true");
  await user.click(button("Friday"));
  await user.click(button("Wednesday"));
  expect(button("Wednesday")).toHaveAttribute("aria-pressed", "false");
  await user.selectOptions(select("Time"), "timed");
  fireEvent.change(screen.getByLabelText("Start time"), { target: { value: "16:20" } });
  const duration = screen.getByRole("spinbutton", { name: "Duration in minutes" });
  await user.clear(duration);
  await user.type(duration, "40");
  await user.selectOptions(select("Ends"), "on");
  fireEvent.change(screen.getByLabelText("End date"), { target: { value: "2028-06-02" } });
  await user.click(button("Create recurrence"));
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Could not save the recurrence change.",
  );
  expect(screen.getByLabelText("Start time")).toHaveValue("16:20");
  available = true;
  await user.click(button("Create recurrence"));
  expect(await screen.findByRole("status")).toHaveTextContent("Back to week plan");
  const writes = requests("time_create_series");
  expect(writes[1]).toEqual(writes[0]);
  expect(writes[0]).toMatchObject({
    p_workspace_id: "w",
    p_request_id: expect.any(String),
    p_fields: {
      kind: "meeting",
      time_mode: "timed",
      start_time: "16:20",
      duration_minutes: 40,
      weekdays: [5],
      end_kind: "on",
      end_date: "2028-06-02",
      end_count: null,
    },
  });
});

it("uses the original recurrence date when ending a moved occurrence and refreshes a failed impact preview", async () => {
  const moved = series("moved", "Water plants", {
    preset: "weekdays",
    end_kind: "on",
    end_date: "2028-06-09",
  });
  let previewAvailable = false;
  let saveAvailable = false;
  const requests = backend({
    rows: [moved],
    dates: [{ series_id: moved.id, plan_date: "2028-03-20", occurrence_date: "2028-03-17" }],
    respond: ({ endpoint }) => {
      if (endpoint === "time_preview_series_action" && !previewAvailable)
        return failure("503", 503);
      if (endpoint === "time_apply_series_action") {
        if (!saveAvailable) return failure("PT409", 409);
        return Response.json("saved");
      }
    },
  });
  const user = show();
  const upcoming = await screen.findByText("Mar 20, 2028", { exact: true });
  expect(upcoming).toHaveAttribute("datetime", "2028-03-20");
  expect(upcoming.parentElement).toHaveTextContent("Next: Mar 20, 2028");
  await user.click(button("Recurrence actions for Water plants"));
  await user.click(screen.getByRole("menuitem", { name: "End this and future" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("Could not calculate the impact.");
  expect(button("End this and future")).toBeDisabled();

  previewAvailable = true;
  await user.click(button("Retry"));
  expect(
    await screen.findByText("2 manually changed occurrences will stay.", { exact: true }),
  ).toBeVisible();
  await user.click(button("End this and future"));
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "The recurrence changed. Reopen it and try again.",
  );
  await user.click(
    screen.getByRole("checkbox", { name: "Reset manually changed occurrences too" }),
  );
  expect(await screen.findByText("7 occurrences will change.", { exact: true })).toBeVisible();
  saveAvailable = true;
  await user.click(button("End this and future"));
  expect(await screen.findByRole("dialog", { name: "Recurrences" })).toBeVisible();
  expect(requests("time_preview_series_action").at(-1)).toEqual({
    p_workspace_id: "w",
    p_series_id: moved.id,
    p_occurrence_date: "2028-03-17",
    p_reset_exceptions: true,
  });
  expect(requests("time_apply_series_action").at(-1)).toEqual({
    p_workspace_id: "w",
    p_series_id: moved.id,
    p_expected_revision: 8,
    p_action: { type: "end", occurrence_date: "2028-03-17", reset_exceptions: true },
  });
});

it("retries the list, shows rule and zone details, and restores a deleted series", async () => {
  const rows = [
    series("paused", "Dormant inspection", { enabled: false, end_kind: "after", end_count: 1 }),
    series("active", "Payroll check", {
      preset: "custom",
      frequency: "month",
      interval: 2,
      weekdays: [5],
      monthly_pattern: "weekday_ordinal",
      month_ordinal: 5,
      start_time: "08:40:00",
      time_zone: "America/Los_Angeles",
    }),
    series("deleted", "On-site check", { deleted_at: today }),
  ];
  let rosterAvailable = false;
  const requests = backend({
    rows,
    respond: ({ endpoint, fields }) => {
      if (endpoint === "time_recurrence_series" && !rosterAvailable) return failure("503", 503);
      if (endpoint === "time_apply_series_action" && fields.p_series_id === "deleted") {
        rows[2].deleted_at = null;
        return Response.json("restored");
      }
    },
  });
  const user = show();
  expect(screen.getByRole("status")).toHaveTextContent("Loading...");
  expect(await screen.findByRole("alert")).toHaveTextContent("Could not load recurrences.");
  rosterAvailable = true;
  await user.click(button("Retry"));
  expect(
    await screen.findByText("Every 2 months · Last Fri · 08:40", { exact: true }),
  ).toBeVisible();
  expect(
    screen.getByText("No upcoming occurrence · Repeats in America/Los_Angeles.", { exact: true }),
  ).toBeVisible();
  expect(screen.getByText("Every week · Wed · 1 occurrence", { exact: true })).toBeVisible();
  expect(screen.getByText("Paused", { exact: true })).toBeVisible();
  expect(screen.queryByText("On-site check", { exact: true })).not.toBeInTheDocument();
  await user.click(button("Deleted recurrences"));
  expect(button("Deleted recurrences")).toHaveAttribute("aria-pressed", "true");
  expect(screen.queryByRole("button", { name: "Create recurrence" })).not.toBeInTheDocument();
  expect(screen.getByText("On-site check", { exact: true })).toBeVisible();
  await user.click(button("Restore"));
  expect(await screen.findByText("No deleted recurrences.", { exact: true })).toBeVisible();
  await user.click(button("Deleted recurrences"));
  expect(screen.getByText("On-site check", { exact: true })).toBeVisible();
  expect(requests("time_apply_series_action")).toEqual([
    {
      p_workspace_id: "w",
      p_series_id: "deleted",
      p_expected_revision: 3,
      p_action: { type: "restore" },
    },
  ]);
});

it("previews pausing in the series time zone and can resume after a failed write", async () => {
  const recurring = series("meeting", "Compost pickup", { time_zone: "America/Los_Angeles" });
  let resumeAvailable = false;
  const requests = backend({
    rows: [recurring],
    respond: ({ endpoint, fields }) => {
      if (endpoint !== "time_apply_series_action") return undefined;
      const resume = (fields.p_action as { type: string }).type === "resume";
      if (resume && !resumeAvailable) return failure("503", 503);
      recurring.enabled = resume;
      recurring.revision = 8;
      return Response.json("saved");
    },
  });
  const user = show();
  async function actions() {
    await user.click(
      await screen.findByRole("button", { name: "Recurrence actions for Compost pickup" }),
    );
    return within(screen.getByRole("menu"));
  }
  expect(
    (await actions()).queryByRole("menuitem", { name: "End this and future" }),
  ).not.toBeInTheDocument();
  await user.click(screen.getByRole("menuitem", { name: "Pause recurrence" }));
  expect(await screen.findByText("5 occurrences will change.", { exact: true })).toBeVisible();
  expect(
    screen.queryByRole("checkbox", { name: "Reset manually changed occurrences too" }),
  ).not.toBeInTheDocument();
  await user.click(button("Pause recurrence"));
  expect(
    await screen.findByText("Paused · Repeats in America/Los_Angeles.", { exact: true }),
  ).toBeVisible();
  await user.click((await actions()).getByRole("menuitem", { name: "Resume recurrence" }));
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Could not save the recurrence change.",
  );
  expect(screen.queryByRole("button", { name: "Retry" })).not.toBeInTheDocument();
  resumeAvailable = true;
  await user.click((await actions()).getByRole("menuitem", { name: "Resume recurrence" }));
  await waitFor(() => expect(screen.queryByRole("alert")).not.toBeInTheDocument());
  expect(
    await screen.findByText("No upcoming occurrence · Repeats in America/Los_Angeles.", {
      exact: true,
    }),
  ).toBeVisible();
  expect(requests("time_preview_series_action")).toEqual([
    {
      p_workspace_id: "w",
      p_series_id: "meeting",
      p_occurrence_date: "2028-03-14",
      p_reset_exceptions: false,
    },
  ]);
  expect(requests("time_apply_series_action").at(-1)).toEqual({
    p_workspace_id: "w",
    p_series_id: "meeting",
    p_expected_revision: 8,
    p_action: { type: "resume" },
  });
});
