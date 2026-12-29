import React from "react";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { beforeEach, expect, it, vi } from "vitest";
import messages from "@/messages/en.json";
import { TimeTrash } from "./trash";

const hooks = vi.hoisted(() => ({ list: vi.fn(), mutate: vi.fn() }));
vi.mock("@/hooks/use-time-trash", () => ({
  useTimeTrash: hooks.list,
  useTimeTrashMutation: hooks.mutate,
}));
vi.mock("./task-batch-restore", () => ({ TaskBatchRestore: () => null }));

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

function show() {
  render(
    <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
      <TimeTrash data={data} />
    </NextIntlClientProvider>,
  );
  return userEvent.setup();
}

beforeEach(() => {
  hooks.mutate.mockClear();
  hooks.list.mockReturnValue({ data: [project, task] });
  hooks.mutate.mockReturnValue({
    mutateAsync: vi.fn().mockResolvedValue(undefined),
    reset: vi.fn(),
  });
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
});

it("uses the same bundle for restore and requires a separate count confirmation for purge", async () => {
  const user = show();
  expect(screen.getByText("1 nested item")).toBeVisible();
  await user.click(screen.getAllByRole("button", { name: "Restore", exact: true })[0]);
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
