import React from "react";
import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createTranslator, NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import messages from "@/messages/en.json";
import { TimeTrashError } from "@/hooks/use-time-trash";
import { TimeTrash } from "./trash";

const hooks = vi.hoisted(() => ({
  list: vi.fn(),
  mutate: vi.fn(),
  batch: vi.fn((_props: unknown) => null),
}));
vi.mock("@/hooks/use-time-trash", async (load) => ({
  ...(await load<typeof import("@/hooks/use-time-trash")>()),
  useTimeTrash: hooks.list,
  useTimeTrashMutation: hooks.mutate,
}));
vi.mock("./task-batch-restore", () => ({ TaskBatchRestore: hooks.batch }));

const labels = createTranslator({ locale: "en", messages, namespace: "time.trash" });
const dataLabels = messages.time.catalog;

const project = {
  kind: "project",
  id: "p1",
  revision: 2,
  team_id: "team",
  title: "Atlas",
  identifier: "PRJ-1",
  deleted_at: "2026-12-01T12:00:00Z",
  actor_id: "me",
  actor_kind: "human",
  actor_name: "Ana",
  bundle_kind: "project",
  bundle_id: "p1",
  can_restore: true,
  can_purge: true,
  purge_count: 2,
  kept_count: 0,
};

const task = {
  ...project,
  kind: "task",
  id: "task",
  title: "Write note",
  identifier: "HOME-101",
  project_title: "Atlas",
  blocker_title: "Atlas",
  blocker_kind: "project",
  can_purge: false,
};

const data = {
  me: { id: "me" },
  workspace: { id: "ws", time_zone: "UTC" },
  teams: [{ id: "team", name: "Home" }],
} as never;

function show(overrides: Partial<React.ComponentProps<typeof TimeTrash>> = {}) {
  render(
    <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
      <TimeTrash data={data} {...overrides} />
    </NextIntlClientProvider>,
  );
  return userEvent.setup();
}

beforeEach(() => {
  hooks.mutate.mockClear();
  hooks.batch.mockClear();
  hooks.list.mockReturnValue({ data: [project, task] });
  hooks.mutate.mockReturnValue({
    mutateAsync: vi.fn().mockResolvedValue(undefined),
    reset: vi.fn(),
  });
});

afterEach(() => {
  vi.useRealTimers();
});

it("shows one bundle, reveals nested matches and restores a task without its project", async () => {
  const user = show();
  expect(screen.getByText("Write note")).not.toBeVisible();
  await user.type(screen.getByRole("searchbox", { name: "Search trash" }), "HOME-101");
  const taskRow = screen.getByRole("listitem");
  expect(taskRow).toHaveTextContent("Write note");
  expect(taskRow).toHaveTextContent("Atlas");
  expect(taskRow).toHaveTextContent("Ana");
  await user.click(within(taskRow).getByRole("button", { name: "Restore" }));
  const dialog = within(screen.getByRole("dialog"));
  expect(dialog.getByText("“Atlas” is in the trash.")).toBeVisible();
  await user.click(dialog.getByRole("button", { name: "Restore without the binding" }));
  expect(hooks.mutate.mock.results[0].value.mutateAsync).toHaveBeenCalledWith(
    expect.objectContaining({
      type: "restore",
      kind: "task",
      id: "task",
      revision: 2,
      mode: "single",
    }),
  );
  expect(await screen.findByRole("status")).toHaveTextContent(labels("restoredWithout"));
});

it("uses the same bundle for restore and requires a separate count confirmation for purge", async () => {
  const user = show();
  expect(screen.getByText("1 nested item")).toBeVisible();
  await user.click(screen.getAllByRole("button", { name: /^Restore$/ })[0]);
  expect(hooks.mutate.mock.results[0].value.mutateAsync).toHaveBeenCalledWith(
    expect.objectContaining({ type: "restore", kind: "project", id: "p1", mode: "bundle" }),
  );
  await user.click(screen.getByRole("button", { name: "Actions for Atlas" }));
  await user.click(screen.getByRole("menuitem", { name: "Delete permanently" }));
  const dialog = within(screen.getByRole("dialog"));
  expect(dialog.getByText("Permanently delete “Atlas” and 1 other item?")).toBeVisible();
  await user.click(dialog.getByRole("button", { name: "Delete permanently" }));
  expect(hooks.mutate.mock.results[0].value.mutateAsync).toHaveBeenLastCalledWith(
    expect.objectContaining({ type: "purge", kind: "project", id: "p1", count: 2 }),
  );
  expect(await screen.findByRole("status")).toHaveTextContent(labels("purged"));
});

it("filters by actor, team and date and hides purge for a member", async () => {
  hooks.list.mockReturnValue({ data: [{ ...project, can_purge: false }, task] });
  const user = show();
  await user.click(screen.getByRole("button", { name: "Actions for Atlas" }));
  expect(screen.queryByRole("menuitem", { name: "Delete permanently" })).not.toBeInTheDocument();
  await user.keyboard("{Escape}");
  await user.selectOptions(screen.getByRole("combobox", { name: "Deleted by" }), "others");
  expect(screen.getByText("No items match these filters.")).toBeVisible();
  await user.selectOptions(screen.getByRole("combobox", { name: "Deleted by" }), "me");
  await user.selectOptions(screen.getByRole("combobox", { name: "Team" }), "team");
  expect(screen.getByText("Atlas")).toBeVisible();
  await user.type(screen.getByLabelText("Deleted on or after"), "2026-12-02");
  expect(screen.getByText("No items match these filters.")).toBeVisible();
});

it("filters actors independently and includes the user-local date at both boundaries", () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-04T02:00:00Z"));
  const home = { ...project, deleted_at: "2026-12-02T03:30:00Z" };
  const shared = {
    ...home,
    id: "shared",
    bundle_id: "shared",
    title: "Shared project",
    actor_id: "other-member",
    actor_name: "Mira",
  };
  const agent = {
    ...shared,
    id: "agent",
    bundle_id: "agent",
    title: "Agent project",
    actor_kind: "agent",
    actor_name: "Planner",
    confirmed_by_name: "Mira",
    team_id: "work",
  };
  const automation = {
    ...shared,
    id: "scheduled",
    bundle_id: "scheduled",
    title: "Scheduled project",
    actor_kind: "system",
    actor_name: null,
    team_id: "work",
  };
  hooks.list.mockReturnValue({ data: [home, shared, agent, automation] });
  show({
    data: {
      me: { id: "me" },
      workspace: { id: "ws", time_zone: "America/Los_Angeles" },
      teams: [
        { id: "team", name: "Home" },
        { id: "work", name: "Work" },
        { id: "empty", name: "Empty" },
      ],
    } as never,
  });
  const actor = screen.getByRole("combobox", { name: labels("actor") });
  const team = screen.getByRole("combobox", { name: labels("team") });

  expect(screen.getByRole("button", { name: /^All/ })).toHaveTextContent("4");
  expect(within(team).queryByRole("option", { name: "Empty" })).not.toBeInTheDocument();
  fireEvent.change(actor, { target: { value: "others" } });
  expect(screen.getByText("Shared project")).toBeVisible();
  expect(screen.queryByText("Atlas")).not.toBeInTheDocument();
  expect(screen.queryByText("Agent project")).not.toBeInTheDocument();
  expect(screen.queryByText("Scheduled project")).not.toBeInTheDocument();
  fireEvent.change(actor, { target: { value: "agents" } });
  expect(screen.getByRole("listitem")).toHaveTextContent("Agent project");
  expect(screen.getByText(/Planner · confirmed by Mira/)).toBeVisible();
  fireEvent.change(actor, { target: { value: "automation" } });
  expect(screen.getByRole("listitem")).toHaveTextContent("Scheduled project");
  expect(screen.getByText(/^Automation ·/)).toBeVisible();
  fireEvent.change(actor, { target: { value: "me" } });
  expect(screen.getByRole("listitem")).toHaveTextContent("Atlas");

  fireEvent.change(actor, { target: { value: "anyone" } });
  fireEvent.change(team, { target: { value: "team" } });
  fireEvent.change(screen.getByLabelText(labels("after")), { target: { value: "2026-12-01" } });
  fireEvent.change(screen.getByLabelText(labels("before")), { target: { value: "2026-12-01" } });
  expect(screen.getByRole("button", { name: /^All/ })).toHaveTextContent("2");
  expect(screen.getByText("Atlas")).toBeVisible();
  expect(screen.getAllByText(/2 days/)).toHaveLength(2);
  fireEvent.change(screen.getByLabelText(labels("before")), { target: { value: "2026-11-30" } });
  expect(screen.getByText(labels("emptyResults"))).toBeVisible();
});

it("passes only visible restorable tasks to batch recovery and clears selection when tabs change", () => {
  const restorable = { ...task, bundle_kind: "task", bundle_id: task.id };
  const locked = {
    ...restorable,
    id: "locked",
    bundle_id: "locked",
    title: "Read-only task",
    can_restore: false,
  };
  hooks.list.mockReturnValue({ data: [project, restorable, locked] });
  show({ initialKind: "task" });
  const selectable = screen.getByRole("checkbox", {
    name: labels("selectTask", { name: task.title }),
  });
  expect(
    screen.queryByRole("checkbox", { name: labels("selectTask", { name: locked.title }) }),
  ).toBeNull();

  fireEvent.click(selectable);

  expect(hooks.batch.mock.lastCall?.[0]).toMatchObject({
    workspaceId: "ws",
    items: [
      {
        task_id: task.id,
        revision: task.revision,
        title: task.title,
        identifier: task.identifier,
      },
    ],
  });
  fireEvent.change(screen.getByRole("searchbox", { name: labels("search") }), {
    target: { value: "read-only task" },
  });
  expect(hooks.batch.mock.lastCall?.[0]).toMatchObject({ items: [] });
  fireEvent.click(screen.getByRole("button", { name: /^Projects/ }));
  fireEvent.change(screen.getByRole("searchbox", { name: labels("search") }), {
    target: { value: "" },
  });
  fireEvent.click(screen.getByRole("button", { name: /^Tasks/ }));
  expect(
    screen.getByRole("checkbox", { name: labels("selectTask", { name: task.title }) }),
  ).not.toBeChecked();
});

it("restores a filtered nested task through its original bundle", async () => {
  show();
  fireEvent.change(screen.getByRole("searchbox", { name: labels("search") }), {
    target: { value: "  home-101  " },
  });
  const row = screen.getByRole("listitem");
  const mutation = hooks.mutate.mock.results[0].value.mutateAsync;

  fireEvent.click(within(row).getByRole("button", { name: labels("restoreBundle") }));

  expect(mutation).toHaveBeenCalledExactlyOnceWith({
    id: "p1",
    kind: "project",
    revision: 2,
    type: "restore",
    mode: "bundle",
  });
  expect(await screen.findByRole("status")).toHaveTextContent(labels("restored"));
});

it("offers recovery of kept children and keeps a stale restore open for retry", async () => {
  const parent = {
    ...task,
    bundle_kind: "task",
    bundle_id: task.id,
    blocker_title: null,
    blocker_kind: null,
    kept_count: 2,
  };
  const mutateAsync = vi
    .fn()
    .mockRejectedValueOnce(new TimeTrashError("PT409"))
    .mockResolvedValueOnce(undefined);
  hooks.list.mockReturnValue({ data: [parent] });
  hooks.mutate.mockReturnValue({ mutateAsync, reset: vi.fn() });
  show();

  fireEvent.click(screen.getByRole("button", { name: dataLabels.restore }));
  const dialog = within(screen.getByRole("dialog"));
  const restore = dialog.getByRole("button", { name: labels("restoreKept") });
  expect(dialog.getByText(labels("keptChoice", { count: 2 }))).toBeVisible();
  expect(dialog.getByRole("button", { name: labels("restoreSingle") })).toBeEnabled();
  fireEvent.click(restore);

  expect(await dialog.findByRole("alert")).toHaveTextContent(labels("changed"));
  fireEvent.click(restore);
  expect(await screen.findByRole("status")).toHaveTextContent(labels("restored"));
  expect(mutateAsync).toHaveBeenLastCalledWith({
    id: task.id,
    kind: "task",
    revision: 2,
    type: "restore",
    mode: "kept_children",
  });
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
});
