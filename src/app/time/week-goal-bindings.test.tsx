import React, { useState } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  act,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { expect, it, vi } from "vitest";
import type { CatalogDirection } from "@/hooks/use-time-catalog";
import {
  useTimeGoalActions,
  useTimeGoalPeriods,
  type TimeGoalPeriod,
} from "@/hooks/use-time-goals";
import type { TimeTask } from "@/hooks/use-time-tasks";
import messages from "@/messages/en.json";
import { GoalBindings } from "./week-goal-bindings";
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
      from: db.from.bind(db),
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

function show(fields: Partial<TimeGoalPeriod> = {}, reviewing = false, writable = true) {
  function Host() {
    const [feedback, setFeedback] = useState("");
    return (
      <>
        <WeekGoalDetail
          workspaceId="workspace"
          goal={{ ...goal, ...fields }}
          tasks={tasks}
          directions={directions}
          writable={writable}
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
const checked = (name: string) => screen.getByLabelText(name, { selector: "input[type=checkbox]" });
const scope = { p_workspace_id: "workspace", p_goal_id: "goal", p_expected_revision: 3 };
const failed = (code: string, status: number) =>
  Response.json({ code, message: "Failed" }, { status });

it("lists linked entries with the live project and prevents re-including a completed task", () => {
  show();
  fireEvent.click(screen.getByText("Choose tasks and directions"));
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
  fireEvent.click(checked("Prepare draft"));
  expect(button("Include")).toBeEnabled();
  expect(button("Clear binding")).toBeDisabled();
  fireEvent.click(checked("Prepare draft"));
  expect(checked("Prepare draft")).not.toBeChecked();
  fireEvent.click(checked("Collect signaturesInclude"));
  expect(button("Include")).toBeDisabled();
  expect(button("Exclude")).toBeEnabled();
  fireEvent.click(checked("Prepare draft"));
  expect(button("Include")).toBeEnabled();
});

it("preserves selection through search and a failed include, and excludes eligible closed tasks on retry", async () => {
  const attempt = Promise.withResolvers<Response>();
  const calls = backend(({ fields }) =>
    fields.p_action === "include" ? attempt.promise : undefined,
  );
  show();
  fireEvent.click(screen.getByText("Choose tasks and directions"));
  const search = screen.getByRole("searchbox", { name: "Find a task or direction" });
  fireEvent.click(checked("Collect signaturesInclude"));
  for (const name of [
    "Prepare draft",
    "Schedule reviewExcluded",
    "Train staffInclude",
    "Former directionExcluded",
  ])
    fireEvent.click(checked(name));
  fireEvent.change(search, { target: { value: " INVOICES " } });
  expect(screen.getAllByText("No available items.")).toHaveLength(1);
  fireEvent.click(checked("Invoices"));
  fireEvent.change(search, { target: { value: "" } });
  expect(checked("Train staffInclude")).toBeChecked();
  fireEvent.click(button("Include"));
  await waitFor(() => expect(button("Exclude")).toBeDisabled());
  expect(button("Remove exclusion · Schedule review")).toBeDisabled();
  attempt.resolve(failed("503", 503));
  expect(await screen.findByRole("alert")).toHaveTextContent("Could not save this goal change.");
  expect(checked("Invoices")).toBeChecked();
  expect(checked("Collect signaturesInclude")).toBeChecked();
  fireEvent.click(button("Exclude"));
  await waitFor(() => expect(checked("Invoices")).not.toBeChecked());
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
  show();
  fireEvent.click(screen.getByText("Choose tasks and directions"));
  fireEvent.click(checked("Train staffInclude"));
  fireEvent.click(checked("Former directionExcluded"));
  expect(button("Include")).toBeDisabled();
  expect(button("Exclude")).toBeDisabled();
  fireEvent.click(button("Clear binding"));
  await waitFor(() => expect(checked("Train staffInclude")).not.toBeChecked());
  expect(checked("Former directionExcluded")).not.toBeChecked();

  fireEvent.click(checked("Prepare draft"));
  fireEvent.click(button("Clear binding · Collect signatures"));
  await waitFor(() => expect(checked("Prepare draft")).not.toBeChecked());
  fireEvent.click(checked("Invoices"));
  fireEvent.click(button("Remove exclusion · Former direction"));
  await waitFor(() => expect(checked("Invoices")).not.toBeChecked());
  expect(calls.map(({ fields }) => fields)).toEqual([
    { ...scope, p_action: "clear", p_task_ids: ["foreign"], p_direction_ids: ["removed"] },
    { ...scope, p_action: "clear", p_task_ids: ["done"] },
    { ...scope, p_action: "clear", p_direction_ids: ["removed"] },
  ]);
  fireEvent.change(screen.getByRole("searchbox"), { target: { value: "unknown" } });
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

it("keeps a deep direction discoverable without its ancestors and caps visual indentation", () => {
  const tree = Array.from({ length: 7 }, (_, index) =>
    direction(`level-${index}`, index === 6 ? "Deep invoices" : `Level ${index}`, {
      parent_id: index > 0 ? `level-${index - 1}` : null,
    }),
  ).reverse();
  render(
    <NextIntlClientProvider locale="en" timeZone="UTC" messages={messages}>
      <GoalBindings goal={goal} tasks={[]} directions={tree} pending={false} apply={vi.fn()} />
    </NextIntlClientProvider>,
  );
  fireEvent.click(screen.getByText("Choose tasks and directions"));
  expect(screen.getAllByRole("checkbox").map((box) => box.parentElement?.textContent)).toEqual([
    "Level 0",
    "Level 1",
    "Level 2",
    "Level 3",
    "Level 4",
    "Level 5",
    "Deep invoices",
  ]);
  fireEvent.change(screen.getByRole("searchbox", { name: "Find a task or direction" }), {
    target: { value: "  dEep INVOICES  " },
  });
  const result = checked("Deep invoices");
  expect(screen.getAllByRole("checkbox")).toHaveLength(1);
  expect(result.closest("li")).toHaveStyle({ paddingInlineStart: "50px" });
});

it("only submits eligible selected tasks and directions after the pending write ends", async () => {
  const apply = vi.fn().mockResolvedValue(true);
  const component = (pending: boolean) => (
    <NextIntlClientProvider locale="en" timeZone="UTC" messages={messages}>
      <GoalBindings
        goal={goal}
        tasks={tasks}
        directions={directions}
        pending={pending}
        apply={apply}
      />
    </NextIntlClientProvider>
  );
  const view = render(component(true));
  fireEvent.click(screen.getByText("Choose tasks and directions"));
  fireEvent.click(checked("Prepare draft"));
  fireEvent.click(checked("Train staffInclude"));
  fireEvent.click(checked("Former directionExcluded"));
  fireEvent.click(checked("Invoices"));
  expect(button("Include")).toBeDisabled();
  expect(button("Exclude")).toBeDisabled();
  expect(button("Clear binding")).toBeDisabled();
  expect(button("Remove exclusion · Former direction")).toBeDisabled();
  fireEvent.click(button("Include"));
  expect(apply).not.toHaveBeenCalled();
  view.rerender(component(false));
  await act(async () => {
    fireEvent.click(button("Include"));
  });
  expect(apply).toHaveBeenCalledExactlyOnceWith({
    action: "include",
    taskIds: ["open"],
    directionIds: ["child"],
  });
  expect(checked("Prepare draft")).not.toBeChecked();
  expect(checked("Invoices")).not.toBeChecked();
});

it("keeps a stale saved binding selected without issuing an empty clear request", async () => {
  const apply = vi.fn().mockResolvedValue(true);
  const component = (availableTasks: TimeTask[]) => (
    <NextIntlClientProvider locale="en" timeZone="UTC" messages={messages}>
      <GoalBindings
        goal={goal}
        tasks={availableTasks}
        directions={directions}
        pending={false}
        apply={apply}
      />
    </NextIntlClientProvider>
  );
  const { rerender } = render(component(tasks));
  fireEvent.click(screen.getByText("Choose tasks and directions"));
  fireEvent.click(checked("Train staffInclude"));
  rerender(component(tasks.filter(({ id }) => id !== "foreign")));
  expect(screen.queryByRole("checkbox", { name: /Train staff/ })).toBeNull();
  await act(async () => fireEvent.click(button("Clear binding")));
  expect(apply).not.toHaveBeenCalled();
  rerender(component(tasks));
  expect(checked("Train staffInclude")).toBeChecked();
});

it.each([100, 101])(
  "loads %i task-linked goals in batches and omits the missing detail",
  async (length) => {
    const progress = Array.from({ length }, (_, index) => ({
      goal_id: `goal-${index}`,
      status: "in_progress",
      task_ids: ["open"],
      completed_task_ids: [],
      work_seconds: index,
    }));
    const detailIds: string[][] = [];
    fetchDb.mockImplementation(async (input, init) => {
      const uri = new URL(String(input));
      if (uri.pathname.endsWith("/time_read_goal_periods")) {
        expect(JSON.parse(String(init?.body))).toEqual({
          p_workspace_id: "workspace",
          p_task_id: "open",
        });
        return Response.json(progress);
      }
      const ids = (uri.searchParams.get("id") ?? "").slice(4, -1).split(",").filter(Boolean);
      detailIds.push(ids);
      if (detailIds.length > 2) return Response.json({ code: "unexpected" }, { status: 500 });
      return Response.json(
        ids
          .filter((id) => id !== "goal-50")
          .map((id) => ({
            id,
            title: `Detail ${id}`,
            time_goal_tasks: [{ task_id: "open", mode: "include" }],
            time_goal_directions: [{ direction_id: "parent", mode: "exclude" }],
          })),
      );
    });
    const cache = new QueryClient();
    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <QueryClientProvider client={cache}>{children}</QueryClientProvider>
    );
    const { result } = renderHook(() => useTimeGoalPeriods("workspace", { taskId: "open" }), {
      wrapper,
    });
    await waitFor(() => expect(result.current.data).toHaveLength(length - 1));
    expect(detailIds).toEqual([
      progress.slice(0, 100).map((row) => row.goal_id),
      ...(length === 101 ? [["goal-100"]] : []),
    ]);
    expect(result.current.data?.at(-1)).toEqual(
      expect.objectContaining({
        id: `goal-${length - 1}`,
        title: `Detail goal-${length - 1}`,
        taskIds: ["open"],
        workSeconds: length - 1,
        taskBindings: [{ task_id: "open", mode: "include" }],
        directionBindings: [{ direction_id: "parent", mode: "exclude" }],
      }),
    );
    expect(result.current.data?.some(({ id }) => id === "goal-50")).toBe(false);
  },
);

it("keeps weekly goals in progress order when detail rows arrive in ID order", async () => {
  const first = { ...goal, id: "later-id", title: "First goal" };
  const second = { ...goal, id: "earlier-id", title: "Second goal" };
  const rows = [first, second].map((row, index) => ({
    goal_id: row.id,
    status: index === 0 ? "achieved" : "missed",
    task_ids: index === 0 ? ["done"] : [],
    completed_task_ids: index === 0 ? ["done"] : [],
    work_seconds: index === 0 ? 90 : 0,
  }));
  fetchDb.mockImplementation(async (input, init) => {
    const url = new URL(String(input));
    if (url.pathname.endsWith("/time_read_goal_periods")) {
      expect(JSON.parse(String(init?.body))).toEqual({
        p_workspace_id: "workspace",
        p_week_start: week,
      });
      return Response.json(rows);
    }
    expect(url.searchParams.get("week_start")).toBe(`eq.${week}`);
    expect(url.searchParams.get("id")).toBeNull();
    return Response.json(
      [second, first].map((row) => ({
        ...row,
        time_goal_tasks: [],
        time_goal_directions: [],
      })),
    );
  });
  const cache = new QueryClient();
  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={cache}>{children}</QueryClientProvider>
  );
  const { result } = renderHook(() => useTimeGoalPeriods("workspace", { weekStart: week }), {
    wrapper,
  });
  await waitFor(() =>
    expect(
      result.current.data?.map(({ id, title, status, workSeconds }) => [
        id,
        title,
        status,
        workSeconds,
      ]),
    ).toEqual([
      [first.id, first.title, "achieved", 90],
      [second.id, second.title, "missed", 0],
    ]),
  );
});

it.each([
  { code: "PT409", status: 409, refresh: true },
  { code: "42501", status: 403, refresh: false },
])(
  "invalidates goal caches only for actionable write failures",
  async ({ code, status, refresh }) => {
    backend(() => failed(code, status));
    const cache = new QueryClient();
    const key = ["time-goals", "user", "workspace", {}];
    const unrelated = ["time-goals", "user", "elsewhere", {}];
    cache.setQueryData(key, [goal]);
    cache.setQueryData(unrelated, []);
    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <QueryClientProvider client={cache}>{children}</QueryClientProvider>
    );
    const { result } = renderHook(() => useTimeGoalActions("workspace"), { wrapper });
    await act(async () => {
      await expect(
        result.current.updateGoal.mutateAsync({
          goalId: goal.id,
          revision: goal.revision,
          patch: { title: "Updated" },
        }),
      ).rejects.toMatchObject({ code });
    });
    expect(
      cache
        .getMutationCache()
        .findAll({ mutationKey: ["time-goals", "user", "workspace"], exact: true })
        .map((m) => m.state.status),
    ).toEqual(["error"]);
    expect(cache.getQueryState(key)?.isInvalidated).toBe(refresh);
    expect(cache.getQueryState(unrelated)?.isInvalidated).toBe(false);
  },
);

const suggestion = "All linked tasks are complete. Was the goal achieved?";

it.each([
  { ids: [], done: [], complete: false, closed: false, suggest: false },
  { ids: ["done", "open"], done: ["done"], complete: false, closed: false, suggest: false },
  { ids: ["done"], done: ["done"], complete: true, closed: false, suggest: false },
  { ids: ["done"], done: ["done"], complete: false, closed: true, suggest: false },
  { ids: ["done"], done: ["done"], complete: false, closed: false, suggest: true },
])(
  "suggests marking an open goal only when all linked tasks are complete ($ids, closed=$closed, achieved=$complete)",
  ({ ids, done, complete, closed, suggest }) => {
    show({
      taskIds: ids,
      completedTaskIds: done,
      completed_at: complete ? week : null,
      period_closed_at: closed ? week : null,
      status: complete ? "achieved" : closed ? "missed" : "in_progress",
    });
    expect(screen.queryByText(suggestion) !== null).toBe(suggest);
    if (!ids.length) {
      expect(screen.getByText("No tasks")).toBeVisible();
      expect(screen.queryByRole("progressbar")).toBeNull();
    }
    if (complete) {
      expect(screen.getByText("Achieved")).toBeVisible();
      expect(screen.queryByRole("button", { name: "Mark achieved" })).toBeNull();
    } else {
      expect(button(closed ? "Mark achieved late" : "Mark achieved")).toBeEnabled();
    }
  },
);

it("keeps historical task names and earlier periods available without offering edits to a reader", () => {
  show(
    { period_closed_at: week, continued_from_goal_id: "old", taskIds: ["done", "deleted"] },
    false,
    false,
  );
  expect(screen.getByText("Collect signatures")).toBeVisible();
  expect(screen.getByText("Task in the saved review")).toBeVisible();
  expect(screen.getAllByRole("button").map((el) => el.textContent)).toEqual(["Previous period"]);
  expect(screen.queryByRole("textbox")).toBeNull();
});

it("rejects a whitespace-only title and sends trimmed live goal fields without changing the note", async () => {
  const calls = backend();
  show();
  expect(screen.getByText("Two approvals")).toBeVisible();
  fireEvent.click(button("Edit goal"));
  expect(screen.queryByRole("button", { name: "Mark achieved" })).toBeNull();
  const title = screen.getByRole("textbox", { name: "Goal title" });
  fireEvent.change(title, { target: { value: "  " } });
  fireEvent.click(button("Save"));
  expect(title).toHaveValue("  ");
  expect(calls).toEqual([]);
  fireEvent.change(title, { target: { value: "  New budget " } });
  fireEvent.change(screen.getByRole("textbox", { name: "Success criterion" }), {
    target: { value: " Sign off " },
  });
  fireEvent.click(button("Save"));
  await screen.findByRole("button", { name: "Edit goal" });
  expect(calls.map(({ fields }) => fields)).toEqual([
    {
      ...scope,
      p_patch: { title: "New budget", success_criterion: "Sign off", outcome_note: "First draft" },
    },
  ]);
});

it.each([
  [false, "Mark achieved", "achieve"],
  [false, "Close without carrying over", "close"],
  [true, "Close without carrying over", "close"],
  [true, "Achieve and close", "achieve_and_close"],
] as const)(
  "sends the outcome note and advances only in review mode (%s, %s)",
  async (reviewing, label, action) => {
    const calls = backend();
    show({ continued_from_goal_id: "old" }, reviewing);
    if (reviewing) {
      const field = screen.getByRole("textbox", { name: "Outcome note" });
      expect(field).toHaveValue("First draft");
      fireEvent.change(field, { target: { value: "Ready" } });
      expect(screen.queryByRole("button", { name: "Edit goal" })).toBeNull();
      expect(screen.queryByRole("button", { name: "Mark achieved" })).toBeNull();
      expect(screen.queryByRole("button", { name: "Previous period" })).toBeNull();
    }
    await act(async () => {
      fireEvent.click(button(label));
    });
    if (reviewing) expect(await screen.findByRole("status")).toHaveTextContent("Review complete");
    else expect(screen.queryByRole("status")).toBeNull();
    expect(calls).toEqual([
      {
        name: "time_apply_goal_action",
        fields: { ...scope, p_action: action, ...(reviewing ? { p_note: "Ready" } : {}) },
      },
    ]);
  },
);

it("distinguishes direction-only selection from locked or canceled bindings", async () => {
  const calls = backend();
  show({
    directionBindings: [...goal.directionBindings, { direction_id: "outside", mode: "include" }],
  });
  fireEvent.click(screen.getByText("Choose tasks and directions"));
  const invoice = checked("Invoices");
  expect(invoice.closest("li")).toHaveStyle({ paddingInlineStart: "10px" });
  expect(invoice.parentElement?.querySelector("svg")).toHaveAttribute("aria-hidden", "true");
  expect(checked("Prepare draft").parentElement?.querySelector("svg")).toBeNull();
  expect(button("Remove exclusion · Former direction")).toHaveAttribute(
    "title",
    "Remove exclusion",
  );
  expect(button("Clear binding · Train staff")).toHaveAttribute("title", "Clear binding");
  expect(button("Clear binding")).toBeDisabled();
  fireEvent.click(checked("Other projectInclude"));
  expect(button("Include")).toBeDisabled();
  expect(button("Exclude")).toBeDisabled();
  expect(button("Clear binding")).toBeEnabled();
  fireEvent.click(checked("Schedule reviewExcluded"));
  expect(button("Include")).toBeDisabled();
  expect(button("Exclude")).toBeEnabled();
  fireEvent.click(checked("Schedule reviewExcluded"));
  expect(checked("Other projectInclude")).toBeChecked();
  fireEvent.click(invoice);
  expect(button("Include")).toBeEnabled();
  fireEvent.click(button("Include"));
  await waitFor(() => expect(invoice).not.toBeChecked());
  expect(calls.map(({ fields }) => fields)).toEqual([
    { ...scope, p_action: "include", p_task_ids: [], p_direction_ids: ["child"] },
  ]);
});
