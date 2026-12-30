import React, { useState } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { expect, it, vi } from "vitest";
import type { CatalogDirection } from "@/hooks/use-time-catalog";
import type { TimeGoalPeriod } from "@/hooks/use-time-goals";
import type { TimeTask } from "@/hooks/use-time-tasks";
import messages from "@/messages/en.json";
import { WeekGoalDetail } from "./week-goal-detail";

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

const week = "2028-03-13";
const goal: TimeGoalPeriod = {
  id: "goal",
  title: "Budget approved",
  week_start: week,
  project_id: "budget",
  revision: 3,
  sort_order: 0,
  success_criterion: "Two approvals",
  outcome_note: "First draft",
  period_closed_at: null,
  completed_at: null,
  continued_from_goal_id: null,
  status: "in_progress",
  taskIds: ["done"],
  completedTaskIds: ["done"],
  workSeconds: 0,
  taskBindings: [
    { task_id: "done", mode: "include" },
    { task_id: "canceled", mode: "exclude" },
    { task_id: "foreign", mode: "include" },
  ],
  directionBindings: [{ direction_id: "removed", mode: "exclude" }],
};
function task(id: string, title: string, fields: Partial<TimeTask> = {}) {
  return { id, title, project_id: "budget", ...fields } as TimeTask;
}
function direction(id: string, name: string, fields: Partial<CatalogDirection> = {}) {
  return { id, name, project_id: "budget", parent_id: null, ...fields } as CatalogDirection;
}
const tasks = [
  task("open", "Prepare draft"),
  task("done", "Collect signatures", { completed_at: week }),
  task("canceled", "Schedule review", { canceled_at: week }),
  task("foreign", "Train staff", { project_id: "outside" }),
  task("unrelated", "Order supplies", { project_id: "outside" }),
  task("archived", "Archived invoice", { archived_at: week }),
  task("finished", "Old approval", { completed_at: week }),
  task("dropped", "Canceled appointment", { canceled_at: week }),
];
const directions = [
  direction("child", "Invoices", { parent_id: "parent" }),
  direction("parent", "Finances"),
  direction("removed", "Former direction", { deleted_at: week }),
  direction("orphan", "Operations", { parent_id: "outside" }),
  direction("outside", "Other project", { project_id: "outside" }),
];

type Fields = Record<string, unknown>;
type Rpc = { name: string; fields: Fields };
function backend(
  handler: (rpc: Rpc) => Response | Promise<Response> | undefined = () => undefined,
) {
  const calls: Rpc[] = [];
  fetchDb.mockImplementation(async (input, init) => {
    const name = new URL(String(input)).pathname.split("/").at(-1)!;
    const fields = JSON.parse(String(init?.body)) as Fields;
    const call = { name, fields };
    calls.push(call);
    return handler(call) ?? Response.json({ revision: 4, continuation_goal_id: null });
  });
  return calls;
}

function show(fields: Partial<TimeGoalPeriod> = {}, reviewing = false) {
  function Host() {
    const [feedback, setFeedback] = useState("");
    return (
      <>
        <WeekGoalDetail
          workspaceId="workspace"
          goal={{ ...goal, ...fields }}
          tasks={tasks}
          directions={directions}
          writable
          reviewing={reviewing}
          onOpenPeriod={(id, date, project) => setFeedback(`${id} · ${date} · ${project}`)}
          onReviewed={() => setFeedback("Review complete")}
        />
        {feedback && <p role="status">{feedback}</p>}
      </>
    );
  }
  render(
    <QueryClientProvider client={new QueryClient()}>
      <NextIntlClientProvider locale="en" timeZone="UTC" messages={messages}>
        <Host />
      </NextIntlClientProvider>
    </QueryClientProvider>,
  );
  return userEvent.setup();
}

const button = (name: string) => screen.getByRole("button", { name });
const checked = (name: string) => screen.getByRole("checkbox", { name });
const scope = { p_workspace_id: "workspace", p_goal_id: "goal", p_expected_revision: 3 };
const failed = (code: string, status: number) =>
  Response.json({ code, message: "Failed" }, { status });

it("preserves selection through search and a failed include, and excludes eligible closed tasks on retry", async () => {
  const attempt = Promise.withResolvers<Response>();
  const calls = backend(({ fields }) =>
    fields.p_action === "include" ? attempt.promise : undefined,
  );
  const user = show();
  await user.click(screen.getByText("Choose tasks and directions"));
  const search = screen.getByRole("searchbox", { name: "Find a task or direction" });
  expect(screen.getAllByRole("checkbox").map((box) => box.parentElement?.textContent)).toEqual([
    "Prepare draft",
    "Collect signaturesInclude",
    "Schedule reviewExcluded",
    "Train staffInclude",
    "Finances",
    "Invoices",
    "Former directionExcluded",
    "Operations",
  ]);
  expect(button("Include")).toBeDisabled();
  await user.click(checked("Prepare draft"));
  await user.click(checked("Prepare draft"));
  expect(checked("Prepare draft")).not.toBeChecked();
  await user.click(checked("Collect signaturesInclude"));
  expect(button("Include")).toBeDisabled();
  expect(button("Exclude")).toBeEnabled();
  for (const name of [
    "Prepare draft",
    "Schedule reviewExcluded",
    "Train staffInclude",
    "Former directionExcluded",
  ])
    await user.click(checked(name));
  await user.type(search, " INVOICES ");
  expect(screen.getAllByText("No available items.")).toHaveLength(1);
  await user.click(checked("Invoices"));
  await user.clear(search);
  expect(checked("Train staffInclude")).toBeChecked();
  await user.click(button("Include"));
  expect(button("Exclude")).toBeDisabled();
  expect(button("Remove exclusion · Schedule review")).toBeDisabled();
  attempt.resolve(failed("503", 503));
  expect(await screen.findByRole("alert")).toHaveTextContent("Could not save this goal change.");
  expect(checked("Invoices")).toBeChecked();
  expect(checked("Collect signaturesInclude")).toBeChecked();
  await user.click(button("Exclude"));
  await vi.waitFor(() => expect(checked("Invoices")).not.toBeChecked());
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  expect(calls.map(({ fields }) => fields)).toEqual([
    { ...scope, p_action: "include", p_task_ids: ["open"], p_direction_ids: ["child"] },
    {
      ...scope,
      p_action: "exclude",
      p_task_ids: ["open", "done", "canceled"],
      p_direction_ids: ["child"],
    },
  ]);
});

it("clears mixed saved bindings, including items no longer eligible to add", async () => {
  const calls = backend();
  const user = show();
  await user.click(screen.getByText("Choose tasks and directions"));
  await user.click(checked("Train staffInclude"));
  await user.click(checked("Former directionExcluded"));
  expect(button("Include")).toBeDisabled();
  expect(button("Exclude")).toBeDisabled();
  await user.click(button("Clear binding"));
  await vi.waitFor(() => expect(checked("Train staffInclude")).not.toBeChecked());
  expect(checked("Former directionExcluded")).not.toBeChecked();

  await user.click(checked("Prepare draft"));
  await user.click(button("Clear binding · Collect signatures"));
  await vi.waitFor(() => expect(checked("Prepare draft")).not.toBeChecked());
  await user.click(checked("Invoices"));
  await user.click(button("Remove exclusion · Former direction"));
  await vi.waitFor(() => expect(checked("Invoices")).not.toBeChecked());
  expect(calls.map(({ fields }) => fields)).toEqual([
    { ...scope, p_action: "clear", p_task_ids: ["foreign"], p_direction_ids: ["removed"] },
    { ...scope, p_action: "clear", p_task_ids: ["done"] },
    { ...scope, p_action: "clear", p_direction_ids: ["removed"] },
  ]);
  await user.type(screen.getByRole("searchbox"), "unknown");
  expect(screen.getAllByText("No available items.")).toHaveLength(2);
});

it("displays the closed snapshot, supports historical unbinding and opens the previous period", async () => {
  const calls = backend();
  const user = show({
    period_closed_at: "2028-03-20",
    status: "missed",
    continued_from_goal_id: "earlier",
    taskIds: ["done", "canceled", "historical"],
    taskBindings: goal.taskBindings,
  });
  expect(screen.getByText("Progress at closure")).toBeVisible();
  expect(screen.getByRole("progressbar", { name: "1 of 3 tasks completed" })).toHaveValue(1);
  expect(screen.queryByText("Choose tasks and directions")).not.toBeInTheDocument();
  expect(
    screen.queryByRole("button", { name: "Unbind from this goal · Schedule review" }),
  ).not.toBeInTheDocument();
  const unbind = button("Unbind from this goal · Task in the saved review");
  await user.click(unbind);
  await vi.waitFor(() => expect(unbind).toBeEnabled());
  expect(button("Mark achieved late")).toBeEnabled();
  await user.click(button("Previous period"));
  expect(screen.getByRole("status")).toHaveTextContent("earlier · 2028-03-06 · budget");
  expect(calls).toEqual([
    {
      name: "time_apply_goal_action",
      fields: {
        ...scope,
        p_action: "exclude",
        p_task_ids: ["historical"],
      },
    },
  ]);
});

it("edits closed-period notes without sending a title and keeps the draft after a stale error", async () => {
  let available = false;
  const calls = backend(() => (available ? Response.json(null) : failed("PT409", 409)));
  const user = show({ period_closed_at: "2028-03-20", taskIds: [], completedTaskIds: [] });
  expect(screen.getByText("No tasks contribute to this goal.")).toBeVisible();
  await user.click(button("Edit goal"));
  expect(screen.queryByRole("textbox", { name: "Goal title" })).not.toBeInTheDocument();
  await user.clear(screen.getByRole("textbox", { name: "Success criterion" }));
  await user.clear(screen.getByRole("textbox", { name: "Outcome note" }));
  await user.type(screen.getByRole("textbox", { name: "Outcome note" }), "  Reviewed  ");
  await user.click(button("Save"));
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "This goal changed. Review the latest details and try again.",
  );
  expect(screen.getByRole("textbox", { name: "Outcome note" })).toHaveValue("  Reviewed  ");
  await user.click(button("Cancel"));
  expect(screen.getByText("First draft")).toBeVisible();
  await user.click(button("Edit goal"));
  expect(screen.getByRole("textbox", { name: "Outcome note" })).toHaveValue("First draft");
  await user.clear(screen.getByRole("textbox", { name: "Outcome note" }));
  available = true;
  await user.click(button("Save"));
  expect(await screen.findByRole("button", { name: "Edit goal" })).toBeVisible();
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  expect(calls.map(({ fields }) => fields)).toEqual([
    { ...scope, p_patch: { success_criterion: null, outcome_note: "Reviewed" } },
    { ...scope, p_patch: { success_criterion: "Two approvals", outcome_note: null } },
  ]);
});

it.each([
  { kind: "create", hint: "create a continuation", reviewing: true },
  { kind: "existing", hint: "already has a continuation", reviewing: false },
])(
  "confirms a $kind continuation using the preview revision",
  async ({ kind, hint, reviewing }) => {
    let available = false;
    const calls = backend(({ name }) =>
      name === "time_preview_goal_carry"
        ? available
          ? Response.json({
              revision: 8,
              kind,
              continuation_goal_id: kind === "existing" ? "next" : null,
              continuation_revision: kind === "existing" ? 2 : null,
              next_week_start: "2028-03-20",
            })
          : failed("503", 503)
        : Response.json({ revision: 9, continuation_goal_id: "next" }),
    );
    const user = show({}, reviewing);
    if (reviewing) {
      await user.clear(screen.getByRole("textbox", { name: "Outcome note" }));
      await user.type(screen.getByRole("textbox", { name: "Outcome note" }), "Still waiting");
    }
    await user.click(button("Carry over"));
    expect(await screen.findByRole("alert")).toHaveTextContent("Could not save this goal change.");
    available = true;
    await user.click(button("Carry over"));
    const preview = await screen.findByRole("status");
    expect(preview).toHaveTextContent(hint);
    await user.click(within(preview).getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    await user.click(button("Carry over"));
    await user.click(await screen.findByRole("button", { name: "Confirm carry over" }));
    if (reviewing) {
      await vi.waitFor(() =>
        expect(screen.getByRole("status")).toHaveTextContent("Review complete"),
      );
    } else {
      await user.click(await screen.findByRole("button", { name: "Open continuation" }));
      expect(screen.getByRole("status")).toHaveTextContent("next · 2028-03-20 · budget");
    }
    expect(calls.at(-1)).toEqual({
      name: "time_apply_goal_action",
      fields: {
        ...scope,
        p_expected_revision: 8,
        p_action: "carry",
        ...(kind === "existing" && {
          p_expected_continuation_id: "next",
          p_expected_continuation_revision: 2,
        }),
        ...(reviewing && { p_note: "Still waiting" }),
      },
    });
  },
);
