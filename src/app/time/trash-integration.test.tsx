import React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createTranslator, NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { TrashRow } from "@/hooks/use-time-trash";
import type { TimeWorkspace } from "@/hooks/use-time-workspace";
import messages from "@/messages/en.json";
import { TimeTrash } from "./trash";

const fetchDb = vi.hoisted(() => vi.fn<typeof fetch>());
vi.mock("@/lib/supabase", async () => {
  const { createClient } = await import("@supabase/supabase-js");
  const session = { user: { id: "user" }, access_token: "token" };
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

const t = createTranslator({ locale: "en", messages, namespace: "time.trash" });
const catalog = messages.time.catalog;
const common = messages.common;
const tracking = messages.time.tracking;
const workspace = {
  me: { id: "me", kind: "human", role: "member" },
  workspace: { id: "home", time_zone: "America/Los_Angeles" },
  teams: [{ id: "team", name: "Home" }],
  settings: { show_time_tracking: true },
} as TimeWorkspace;

function item(
  kind: TrashRow["kind"],
  id: string,
  title: string,
  fields: Partial<TrashRow> = {},
): TrashRow {
  return {
    kind,
    id,
    title,
    identifier: id.toUpperCase(),
    revision: 3,
    team_id: "team",
    deleted_at: "2028-03-15T01:15:00Z",
    bundle_kind: kind,
    bundle_id: id,
    project_title: null,
    direction_title: null,
    parent_title: null,
    actor_kind: "human",
    actor_id: "me",
    actor_name: null,
    confirmed_by_name: null,
    blocker_kind: null,
    blocker_title: null,
    can_restore: true,
    can_purge: false,
    purge_count: 1,
    kept_count: 0,
    ...fields,
  };
}

type Fields = Record<string, unknown>;
type Request = { endpoint: string; fields: Fields };
function backend(
  items: TrashRow[],
  respond?: (request: Request) => Response | Promise<Response> | undefined,
) {
  let rows = items;
  const requests: Request[] = [];
  fetchDb.mockImplementation(async (input, init) => {
    const endpoint = new URL(String(input)).pathname.split("/").at(-1)!;
    const fields = JSON.parse(String(init?.body ?? "{}")) as Fields;
    const request = { endpoint, fields };
    requests.push(request);
    const response = respond?.(request);
    if (response) return response;
    if (endpoint === "time_list_trash") return Response.json(rows);
    if (endpoint === "time_work_intervals") return Response.json([]);
    if (endpoint === "time_restore_trash_item" || endpoint === "time_purge_trash_item") {
      rows = rows.filter((row) => row.id !== fields.p_id || row.kind !== fields.p_kind);
      return Response.json(null);
    }
    throw new Error(`Unexpected request: ${endpoint}`);
  });
  return (endpoint: string) =>
    requests.filter((request) => request.endpoint === endpoint).map(({ fields }) => fields);
}

function show(props: Partial<React.ComponentProps<typeof TimeTrash>> = {}) {
  const cache = new QueryClient();
  render(
    <QueryClientProvider client={cache}>
      <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
        <TimeTrash data={workspace} {...props} />
      </NextIntlClientProvider>
    </QueryClientProvider>,
  );
  return cache;
}

const button = (name: string) => screen.getByRole("button", { name });
const rowFor = (title: string) => within(screen.getByText(title, { exact: true }).closest("li")!);
const openActions = (title: string) =>
  fireEvent.keyDown(button(`Actions for ${title}`), { key: "Enter" });
const fail = (code: string, status = 400) => Response.json({ code, message: "Failed" }, { status });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2028-03-15T20:00:00Z"));
});
afterEach(() => vi.useRealTimers());

it("keeps counts by item type and reveals all visible children of a bundle", async () => {
  backend([
    item("project", "atlas", "Atlas"),
    item("direction", "fieldwork", "Fieldwork", {
      bundle_kind: "project",
      bundle_id: "atlas",
      project_title: "Atlas",
      blocker_kind: "project",
    }),
    item("task", "home-23", "Write notes", {
      bundle_kind: "project",
      bundle_id: "atlas",
      project_title: "Atlas",
      direction_title: "Fieldwork",
    }),
    item("goal", "goal-1", "Send report"),
  ]);
  show();
  await screen.findByText("Atlas", { exact: true });
  const types = within(screen.getByRole("group", { name: t("type") }));
  expect(
    types
      .getAllByRole("button")
      .map((node) => [node.textContent, node.getAttribute("aria-pressed")]),
  ).toEqual([
    ["All 4", "true"],
    ["Projects 1", "false"],
    ["Directions 1", "false"],
    ["Tasks 1", "false"],
    ["Weekly goals 1", "false"],
    [tracking.actual, "false"],
  ]);
  expect(types.getByRole("button", { name: "All 4" })).toHaveClass("bg-primary");
  expect(types.getByRole("button", { name: "Directions 1" })).toHaveClass("border-input");
  expect(screen.getByText("Atlas", { exact: true })).toBeVisible();
  expect(screen.getByText("Send report", { exact: true })).toBeVisible();
  expect(screen.getByText("Write notes", { exact: true })).not.toBeVisible();
  expect(rowFor("Send report").queryByText(catalog.restoreParent)).not.toBeInTheDocument();
  expect(
    rowFor("Send report").queryByRole("button", { name: "Actions for Send report" }),
  ).not.toBeInTheDocument();
  expect(rowFor("Send report").queryByText("0 nested items")).not.toBeInTheDocument();
  const summary = screen.getByText("2 nested items");
  const nested = summary.closest("details")!;
  expect(nested).not.toHaveAttribute("open");
  fireEvent.click(summary);
  expect(nested).toHaveAttribute("open");
  const direction = rowFor("Fieldwork");
  expect(direction.getByText("Direction · FIELDWORK · Atlas")).toBeVisible();
  expect(direction.getByText(catalog.restoreParent)).toBeVisible();
  expect(direction.queryByRole("button", { name: catalog.restore })).not.toBeInTheDocument();
  expect(direction.getByRole("button", { name: t("restoreBundle") })).toBeVisible();
  const task = rowFor("Write notes");
  expect(task.getByText("Task · HOME-23 · Atlas › Fieldwork")).toBeVisible();
  expect(task.getByText(/^Unknown actor · Mar 14, 2028.*6:15 PM · 1 day in trash$/)).toBeVisible();
  expect(task.queryByRole("checkbox")).not.toBeInTheDocument();
  expect(task.queryByText("0 nested items")).not.toBeInTheDocument();
  fireEvent.click(button("Directions 1"));
  expect(types.getByRole("button", { name: "Directions 1" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  expect(types.getByRole("button", { name: "Directions 1" })).toHaveClass("bg-primary");
  expect(types.getByRole("button", { name: "All 4" })).toHaveClass("border-input");
  expect(screen.getAllByRole("listitem")).toHaveLength(1);
  expect(screen.queryByText("Write notes")).not.toBeInTheDocument();
});

it("restores a project without its bundle from the bundle menu", async () => {
  const requests = backend([
    item("project", "atlas", "Atlas"),
    item("task", "notes", "Write notes", { bundle_kind: "project", bundle_id: "atlas" }),
  ]);
  show();
  await screen.findByText("Atlas");
  openActions("Atlas");
  expect(screen.getAllByRole("menuitem").map((node) => node.textContent)).toEqual([
    t("restoreSingle"),
  ]);
  fireEvent.click(screen.getByRole("menuitem", { name: t("restoreSingle") }));
  expect(await screen.findByText(t("restored"))).toHaveAttribute("role", "status");
  expect(screen.queryByText("Atlas")).not.toBeInTheDocument();
  expect(screen.getByText("Write notes")).toBeVisible();
  expect(
    rowFor("Write notes").queryByRole("button", { name: t("restoreBundle") }),
  ).not.toBeInTheDocument();
  expect(requests("time_restore_trash_item")).toEqual([
    {
      p_workspace_id: "home",
      p_kind: "project",
      p_id: "atlas",
      p_expected_revision: 3,
      p_mode: "single",
    },
  ]);
});

it.each([
  ["visible project binding", "Atlas", "bindings"],
  ["unavailable project binding", null, "single"],
] as const)("offers the applicable recovery mode (%s)", async (_label, binding, mode) => {
  const requests = backend([
    item("task", "notes", "Write notes", {
      blocker_kind: "project",
      blocker_title: binding,
      kept_count: 2,
    }),
  ]);
  show();
  const restore = await screen.findByRole("button", { name: catalog.restore });
  expect(rowFor("Write notes").queryByText(catalog.restoreParent)).not.toBeInTheDocument();
  fireEvent.click(restore);
  const dialog = within(screen.getByRole("dialog", { name: catalog.restore }));
  expect(
    dialog.getByText(binding ? t("blockedBy", { name: binding }) : t("unavailableBinding")),
  ).toBeVisible();
  const withBinding = dialog.queryByRole("button", { name: t("restoreWith") });
  if (binding) expect(withBinding).toBeVisible();
  else expect(withBinding).not.toBeInTheDocument();
  expect(dialog.queryByRole("button", { name: t("restoreKept") })).not.toBeInTheDocument();
  fireEvent.click(
    dialog.getByRole("button", { name: binding ? t("restoreWith") : t("restoreWithout") }),
  );
  const status = await screen.findByRole("status");
  expect(status).toHaveTextContent(binding ? t("restored") : t("restoredWithout"));
  expect(screen.getByText(catalog.emptyTrash)).toBeVisible();
  expect(requests("time_restore_trash_item")).toEqual([
    { p_workspace_id: "home", p_kind: "task", p_id: "notes", p_expected_revision: 3, p_mode: mode },
  ]);
});

it("keeps permanent deletion open during a write, reports failure and allows cancellation", async () => {
  const write = Promise.withResolvers<Response>();
  const requests = backend(
    [item("goal", "goal-1", "Send report", { can_purge: true })],
    ({ endpoint }) => (endpoint === "time_purge_trash_item" ? write.promise : undefined),
  );
  show();
  await screen.findByText("Send report");
  openActions("Send report");
  expect(screen.getAllByRole("menuitem").map((node) => node.textContent)).toEqual([catalog.purge]);
  fireEvent.click(screen.getByRole("menuitem", { name: catalog.purge }));
  const confirmation = screen.getByRole("dialog", { name: catalog.purge });
  const dialog = within(confirmation);
  expect(dialog.getByText(t("purgeCount", { name: "Send report", count: 0 }))).toBeVisible();
  const purge = dialog.getByRole("button", { name: catalog.purge });
  fireEvent.click(purge);
  const cancel = dialog.getByRole("button", { name: common.cancel });
  await waitFor(() => expect(cancel).toBeDisabled());
  expect(purge).toBeDisabled();
  fireEvent.keyDown(document, { key: "Escape" });
  expect(confirmation).toBeVisible();
  write.resolve(fail("42501", 403));
  const alert = await dialog.findByRole("alert");
  expect(alert).toHaveTextContent(t("actionError"));
  expect(screen.getAllByRole("alert", { hidden: true })).toEqual([alert]);
  expect(requests("time_purge_trash_item")).toEqual([
    {
      p_workspace_id: "home",
      p_kind: "goal",
      p_id: "goal-1",
      p_expected_revision: 3,
      p_confirm_count: 1,
    },
  ]);
  fireEvent.keyDown(document, { key: "Escape" });
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(screen.getByRole("alert")).toHaveTextContent(t("actionError"));
  expect(screen.getByText("Send report")).toBeVisible();
  openActions("Send report");
  fireEvent.click(screen.getByRole("menuitem", { name: catalog.purge }));
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: common.cancel }));
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(requests("time_purge_trash_item")).toHaveLength(1);
  expect(screen.getByText("Send report")).toBeVisible();
});

it("keeps a catalog restore inline when tasks were left out of the trash", async () => {
  let canRestore = false;
  const requests = backend(
    [item("project", "atlas", "Atlas", { kept_count: 2 }), item("task", "notes", "Write notes")],
    ({ endpoint }) =>
      endpoint === "time_restore_trash_item" && !canRestore ? fail("PT409", 409) : undefined,
  );
  show();
  await screen.findByText("Atlas", { exact: true });
  const restore = rowFor("Atlas").getByRole("button", { name: catalog.restore });
  expect(screen.queryByRole("alert", { hidden: true })).not.toBeInTheDocument();
  fireEvent.click(restore);
  expect(await screen.findByRole("alert")).toHaveTextContent(t("changed"));
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(screen.getByText("Atlas", { exact: true })).toBeVisible();
  canRestore = true;
  fireEvent.click(restore);
  await waitFor(() => expect(screen.queryByText("Atlas", { exact: true })).not.toBeInTheDocument());
  expect(screen.getByRole("status")).toHaveTextContent(t("restored"));
  expect(screen.queryByRole("alert", { hidden: true })).not.toBeInTheDocument();
  fireEvent.click(rowFor("Write notes").getByRole("button", { name: catalog.restore }));
  expect(await screen.findByText(catalog.emptyTrash)).toBeVisible();
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(screen.getByRole("status")).toHaveTextContent(t("restored"));
  expect(screen.queryByRole("alert", { hidden: true })).not.toBeInTheDocument();
  expect(requests("time_restore_trash_item")).toEqual([
    ...Array(2).fill({
      p_workspace_id: "home",
      p_kind: "project",
      p_id: "atlas",
      p_expected_revision: 3,
      p_mode: "single",
    }),
    {
      p_workspace_id: "home",
      p_kind: "task",
      p_id: "notes",
      p_expected_revision: 3,
      p_mode: "single",
    },
  ]);
});

it("retries loading and keeps the separate work records trash behind its tab", async () => {
  let ready = false;
  const onBack = vi.fn();
  const requests = backend([], ({ endpoint }) =>
    endpoint === "time_list_trash" && !ready ? fail("503", 503) : undefined,
  );
  show({ onBack, backLabel: t("backToTasks") });
  const failure = within(await screen.findByRole("alert"));
  expect(failure.getByText(t("loadError"))).toBeVisible();
  expect(screen.queryByText(catalog.emptyTrash)).not.toBeInTheDocument();
  ready = true;
  fireEvent.click(failure.getByRole("button", { name: common.retry }));
  expect(await screen.findByText(catalog.emptyTrash)).toBeVisible();
  expect(requests("time_list_trash")).toHaveLength(2);
  expect(requests("time_work_intervals")).toEqual([]);
  expect(button(tracking.actual)).toHaveClass("border-input");
  fireEvent.click(button(tracking.actual));
  expect(await screen.findByText(tracking.emptyTrash)).toBeVisible();
  expect(button(tracking.actual)).toHaveAttribute("aria-pressed", "true");
  expect(button(tracking.actual)).toHaveClass("bg-primary");
  expect(button("All 0")).toHaveClass("border-input");
  expect(screen.queryByRole("searchbox", { name: t("search") })).not.toBeInTheDocument();
  fireEvent.click(button("All 0"));
  expect(screen.getByText(catalog.emptyTrash)).toBeVisible();
  expect(button(tracking.actual)).toHaveClass("border-input");
  fireEvent.click(button(t("backToTasks")));
  expect(onBack).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ type: "click" }));
});

it.each([
  ["guest", { ...workspace, me: { ...workspace.me, role: "guest" } }],
  ["agent", { ...workspace, me: { ...workspace.me, kind: "agent" } }],
  [
    "tracking hidden",
    { ...workspace, settings: { ...workspace.settings, show_time_tracking: false } },
  ],
] as const)("hides the work records tab when access is %s", async (_label, data) => {
  const requests = backend([]);
  show({ data });
  expect(await screen.findByText(catalog.emptyTrash)).toBeVisible();
  expect(screen.queryByRole("button", { name: tracking.actual })).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: common.back })).not.toBeInTheDocument();
  expect(requests("time_work_intervals")).toEqual([]);
});

it("clears batch selection after a partial restore and preserves the failed task in trash", async () => {
  const rows = [item("task", "home-1", "Send report"), item("task", "home-2", "Write notes")];
  const requests = backend(rows, ({ endpoint }) => {
    if (endpoint !== "time_batch_tasks") return;
    rows.shift();
    return Response.json({
      group_id: null,
      results: [
        { index: 0, status: "applied" },
        { index: 1, status: "failed", code: "forbidden" },
      ],
    });
  });
  show({ initialKind: "task" });
  const first = await screen.findByRole("checkbox", {
    name: t("selectTask", { name: "Send report" }),
  });
  const second = screen.getByRole("checkbox", { name: t("selectTask", { name: "Write notes" }) });
  fireEvent.click(first);
  fireEvent.click(second);
  expect(button("Restore selected (2)")).toBeEnabled();
  fireEvent.click(first);
  expect(button("Restore selected (1)")).toBeEnabled();
  fireEvent.click(first);
  fireEvent.click(button("Restore selected (2)"));
  const dialog = within(screen.getByRole("dialog"));
  fireEvent.click(dialog.getByRole("button", { name: common.apply }));
  expect(await screen.findByText("1 changed · 0 unchanged · 1 failed")).toHaveAttribute(
    "role",
    "status",
  );
  expect(screen.getByText("HOME-2 · Write notes", { exact: true })).toBeVisible();
  expect(screen.queryByText("Send report", { exact: true })).not.toBeInTheDocument();
  expect(second).not.toBeChecked();
  expect(screen.queryByRole("button", { name: /^Restore selected/ })).not.toBeInTheDocument();
  expect(requests("time_batch_tasks")).toEqual([
    {
      p_workspace_id: "home",
      p_items: [
        { task_id: "home-1", revision: 3 },
        { task_id: "home-2", revision: 3 },
      ],
      p_action: { type: "restore" },
    },
  ]);
  fireEvent.click(button("Projects 0"));
  expect(screen.queryByText("1 changed · 0 unchanged · 1 failed")).not.toBeInTheDocument();
  expect(screen.getByText(t("emptyResults"))).toBeVisible();
});

it("omits a selected task from batch recovery after its restore permission changes", async () => {
  const rows = [item("task", "allowed", "Write notes"), item("task", "changed", "Send report")];
  const requests = backend(rows, ({ endpoint }) => {
    if (endpoint !== "time_batch_tasks") return;
    rows.shift();
    return Response.json({ group_id: null, results: [{ index: 0, status: "applied" }] });
  });
  const cache = show({ initialKind: "task" });
  const selectNotes = t("selectTask", { name: "Write notes" });
  const selectReport = t("selectTask", { name: "Send report" });
  fireEvent.click(await screen.findByRole("checkbox", { name: selectNotes }));
  fireEvent.click(screen.getByRole("checkbox", { name: selectReport }));
  expect(button("Restore selected (2)")).toBeEnabled();

  rows[1] = { ...rows[1], can_restore: false };
  await act(() => cache.invalidateQueries({ queryKey: ["time-trash"] }));
  expect(await screen.findByRole("button", { name: "Restore selected (1)" })).toBeEnabled();
  expect(screen.queryByRole("checkbox", { name: selectReport })).not.toBeInTheDocument();
  expect(
    rowFor("Send report").queryByRole("button", { name: catalog.restore }),
  ).not.toBeInTheDocument();
  fireEvent.click(button("Restore selected (1)"));
  fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: common.apply }));
  expect(await screen.findByText("1 changed · 0 unchanged · 0 failed")).toBeVisible();
  expect(screen.getByText("Send report", { exact: true })).toBeVisible();
  expect(screen.queryByText("Write notes", { exact: true })).not.toBeInTheDocument();
  expect(requests("time_batch_tasks")).toEqual([
    {
      p_workspace_id: "home",
      p_items: [{ task_id: "allowed", revision: 3 }],
      p_action: { type: "restore" },
    },
  ]);
});
