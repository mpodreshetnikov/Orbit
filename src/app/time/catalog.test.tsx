import React from "react";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { beforeEach, describe, expect, it, vi } from "vitest";
import messages from "@/messages/en.json";
import { TimeCatalogError } from "@/hooks/use-time-catalog";
import { mondayFor } from "./catalog-dialog";
import { TimeCatalog } from "./catalog";

const hooks = vi.hoisted(() => ({ useTimeCatalog: vi.fn(), useTimeCatalogMutation: vi.fn() }));
vi.mock("@/hooks/use-time-catalog", async (load) => {
  const actual = await load<typeof import("@/hooks/use-time-catalog")>();
  return {
    ...actual,
    useTimeCatalog: hooks.useTimeCatalog,
    useTimeCatalogMutation: hooks.useTimeCatalogMutation,
  };
});

const today = new Date().toISOString().slice(0, 10);
const weekStart = mondayFor(today);
const project = {
  id: "p1",
  name: "Atlas",
  number: 1,
  status: "started",
  color_index: 0,
  icon: null,
  sort_order: 0,
  deleted_at: null,
  revision: 1,
};
const root = {
  id: "d1",
  project_id: "p1",
  parent_id: null,
  name: "Home",
  closed_at: null,
  color_index: 1,
  sort_order: 0,
  deleted_at: null,
  revision: 1,
};
const child = {
  id: "d2",
  project_id: "p1",
  parent_id: "d1",
  name: "Repairs",
  closed_at: null,
  color_index: 2,
  sort_order: 0,
  deleted_at: null,
  revision: 1,
};
const goal = {
  id: "g1",
  project_id: "p1",
  title: "Finish list",
  week_start: weekStart,
  completed_at: null,
  sort_order: 0,
  deleted_at: null,
  revision: 1,
};
const member = {
  id: "m1",
  kind: "human",
  role: "owner",
  status: "active",
  display_name: "Ana",
  handle: "ana",
};
const defaultData = {
  workspace: { id: "w1", name: "Family", time_zone: "UTC", mode: "family" },
  me: member,
  teams: [{ id: "t1", key: "HOME", name: "Home", color_index: 0, archived_at: null }],
  links: [{ member_id: "m1", team_id: "t1", team_role: "team_admin" }],
  settings: {
    time_zone: null,
    closed_on_top: false,
    show_time_tracking: true,
    default_team_id: "t1",
  },
};

function show(
  options: {
    data?: Partial<typeof defaultData>;
    catalog?: Partial<{
      projects: (typeof project)[];
      directions: (typeof root)[];
      goals: (typeof goal)[];
      teams: { project_id: string; team_id: string }[];
    }>;
    queryState?: Record<string, unknown>;
    mutationState?: Record<string, unknown>;
  } = {},
) {
  const mutateAsync = vi.fn(async (_action: unknown) => undefined);
  const reset = vi.fn();
  const data = { ...defaultData, ...options.data };
  hooks.useTimeCatalog.mockReturnValue({
    data: {
      projects: [project],
      directions: [root, child],
      goals: [goal],
      teams: [{ project_id: "p1", team_id: "t1" }],
      ...options.catalog,
    },
    isPending: false,
    isError: false,
    refetch: vi.fn(),
    ...options.queryState,
  });
  hooks.useTimeCatalogMutation.mockReturnValue({
    mutateAsync,
    reset,
    isPending: false,
    isError: false,
    error: null,
    ...options.mutationState,
  });
  const user = userEvent.setup();
  const rendered = render(
    <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
      <TimeCatalog data={data as never} />
    </NextIntlClientProvider>,
  );
  return { user, mutateAsync, reset, ...rendered };
}

beforeEach(() => {
  hooks.useTimeCatalog.mockReset();
  hooks.useTimeCatalogMutation.mockReset();
});

describe("Time catalog screen", () => {
  it("keeps loading and query failure distinct, with a retry action", async () => {
    const refetch = vi.fn();
    hooks.useTimeCatalog.mockReturnValueOnce({ isPending: true });
    const loading = show();
    expect(screen.getByRole("status")).toHaveTextContent("Loading");
    loading.unmount();
    hooks.useTimeCatalog.mockReturnValueOnce({ isError: true, refetch });
    const { user } = show();
    expect(screen.getByRole("alert")).toHaveTextContent("Could not load the catalog");
    await user.click(screen.getByRole("button", { name: "Retry" }));
    expect(refetch).toHaveBeenCalledOnce();
  });

  it("creates a project with the selected team and closes only after success", async () => {
    const { user, mutateAsync } = show({
      data: {
        teams: [
          ...defaultData.teams,
          { id: "t2", key: "WORK", name: "Work", color_index: 1, archived_at: null },
        ],
        links: [...defaultData.links, { member_id: "m1", team_id: "t2", team_role: "member" }],
      },
    });
    await user.click(screen.getByRole("button", { name: "New project" }));
    const dialog = within(screen.getByRole("dialog"));
    await user.type(dialog.getByLabelText("Project name"), "North star");
    await user.selectOptions(dialog.getByLabelText("Team"), "t2");
    await user.click(dialog.getByRole("button", { name: "Create" }));
    expect(mutateAsync).toHaveBeenCalledWith({
      type: "createProject",
      name: "North star",
      teamId: "t2",
    });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("creates a nested direction and a weekly goal for the selected week", async () => {
    const { user, mutateAsync } = show();
    await user.click(screen.getByRole("button", { name: /AtlasPRJ-1/ }));
    await user.click(screen.getByRole("button", { name: "New direction" }));
    let dialog = within(screen.getByRole("dialog"));
    await user.type(dialog.getByLabelText("Direction name"), "Garden");
    await user.selectOptions(dialog.getByLabelText("Parent direction"), "d1");
    await user.click(dialog.getByRole("button", { name: "Create" }));
    expect(mutateAsync).toHaveBeenCalledWith({
      type: "createDirection",
      projectId: "p1",
      name: "Garden",
      parentId: "d1",
    });

    await user.click(screen.getByRole("button", { name: "New weekly goal" }));
    dialog = within(screen.getByRole("dialog"));
    await user.type(dialog.getByLabelText("Goal title"), "Ship the garden");
    fireEvent.change(dialog.getByLabelText("Week starts on"), { target: { value: weekStart } });
    await user.click(dialog.getByRole("button", { name: "Create" }));
    expect(mutateAsync).toHaveBeenLastCalledWith({
      type: "createGoal",
      projectId: "p1",
      title: "Ship the garden",
      weekStart,
    });
  });

  it("refuses a non-Monday week before sending a create request", async () => {
    const { user, mutateAsync } = show();
    await user.click(screen.getByRole("button", { name: /AtlasPRJ-1/ }));
    await user.click(screen.getByRole("button", { name: "New weekly goal" }));
    const dialog = within(screen.getByRole("dialog"));
    await user.type(dialog.getByLabelText("Goal title"), "Bad week");
    fireEvent.change(dialog.getByLabelText("Week starts on"), {
      target: { value: mondayFor(weekStart, 2) },
    });
    await user.click(dialog.getByRole("button", { name: "Create" }));
    expect(dialog.getByRole("alert")).toHaveTextContent("Choose a Monday");
    expect(mutateAsync).not.toHaveBeenCalled();
  });

  it("saves goal completion and offers project close/reopen as revisioned edits", async () => {
    const { user, mutateAsync } = show();
    await user.click(screen.getByRole("button", { name: /AtlasPRJ-1/ }));
    await user.click(screen.getByRole("checkbox"));
    expect(mutateAsync).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "edit",
        kind: "goal",
        id: "g1",
        revision: 1,
        patch: { completed: true },
      }),
    );
    await user.click(screen.getByRole("button", { name: "Actions for Atlas" }));
    await user.click(screen.getByRole("menuitem", { name: "Close" }));
    expect(mutateAsync).toHaveBeenLastCalledWith(
      expect.objectContaining({
        type: "edit",
        kind: "project",
        id: "p1",
        revision: 1,
        patch: { closed: true },
      }),
    );
    cleanup();
    const { user: reopenUser, mutateAsync: reopenMutation } = show({
      catalog: {
        projects: [{ ...project, status: "completed" }],
      },
    });
    await reopenUser.click(screen.getByRole("button", { name: "Actions for Atlas" }));
    await reopenUser.click(screen.getByRole("menuitem", { name: "Reopen" }));
    expect(reopenMutation).toHaveBeenCalledWith(
      expect.objectContaining({ type: "edit", kind: "project", patch: { closed: false } }),
    );
  });

  it("moves a direction up in sibling order and asks before trashing a project", async () => {
    const second = { ...project, id: "p2", name: "Beacon", number: 2, sort_order: 1 };
    const { user, mutateAsync } = show({
      catalog: {
        projects: [project, second],
        directions: [],
        goals: [],
        teams: [
          { project_id: "p1", team_id: "t1" },
          { project_id: "p2", team_id: "t1" },
        ],
      },
    });
    await user.click(screen.getByRole("button", { name: "Actions for Beacon" }));
    await user.click(screen.getByRole("menuitem", { name: "Move up" }));
    expect(mutateAsync).toHaveBeenCalledWith({
      type: "reorder",
      id: "p2",
      revision: 1,
      kind: "project",
      beforeId: "p1",
    });
    await user.click(screen.getByRole("button", { name: "Actions for Atlas" }));
    await user.click(screen.getByRole("menuitem", { name: "Move to trash" }));
    expect(screen.getByRole("dialog")).toHaveTextContent("Move “Atlas” to the trash?");
    await user.click(
      within(screen.getByRole("dialog")).getByRole("button", { name: "Move to trash" }),
    );
    expect(mutateAsync).toHaveBeenLastCalledWith(
      expect.objectContaining({ type: "trash", kind: "project", id: "p1", revision: 1 }),
    );
  });

  it("restores deleted rows and restricts purge to workspace admins", async () => {
    const trashed = { ...project, deleted_at: "2026-12-01T00:00:00Z", revision: 2 };
    const { user, mutateAsync } = show({
      catalog: { projects: [trashed], directions: [], goals: [] },
    });
    await user.click(screen.getByRole("button", { name: "Trash" }));
    const item = within(screen.getByRole("listitem"));
    await user.click(item.getByRole("button", { name: "Restore" }));
    expect(mutateAsync).toHaveBeenCalledWith({
      type: "restore",
      kind: "project",
      id: "p1",
      revision: 2,
    });
    await user.click(screen.getByRole("button", { name: "Actions for Atlas" }));
    await user.click(screen.getByRole("menuitem", { name: "Delete permanently" }));
    await user.click(
      within(screen.getByRole("dialog")).getByRole("button", { name: "Delete permanently" }),
    );
    expect(mutateAsync).toHaveBeenLastCalledWith({
      type: "purge",
      kind: "project",
      id: "p1",
      revision: 2,
    });

    cleanup();
    const { user: memberUser } = show({
      data: { me: { ...member, role: "member" }, links: [] },
      catalog: { projects: [trashed] },
    });
    await memberUser.click(screen.getByRole("button", { name: "Trash" }));
    expect(screen.queryByRole("button", { name: "Restore" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Actions for Atlas" })).not.toBeInTheDocument();
  });

  it("surfaces save errors and closes stale edit dialogs after a conflict", async () => {
    const stale = new TimeCatalogError("PT409");
    const { user } = show({
      mutationState: { mutateAsync: vi.fn().mockRejectedValue(stale), error: stale, isError: true },
    });
    await user.click(screen.getByRole("button", { name: /AtlasPRJ-1/ }));
    await user.click(screen.getByRole("button", { name: "Actions for Home" }));
    await user.click(screen.getByRole("menuitem", { name: "Edit" }));
    const dialog = within(screen.getByRole("dialog"));
    await user.clear(dialog.getByLabelText("Direction name"));
    await user.type(dialog.getByLabelText("Direction name"), "Updated");
    await user.click(dialog.getByRole("button", { name: "Save" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Someone changed this item");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
});
