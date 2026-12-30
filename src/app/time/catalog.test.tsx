import React from "react";
import { cleanup, createEvent, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { beforeEach, describe, expect, it, vi } from "vitest";
import messages from "@/messages/en.json";
import {
  TimeCatalogError,
  type CatalogDirection,
  type CatalogGoal,
  type CatalogProject,
} from "@/hooks/use-time-catalog";
import { mondayFor } from "./catalog-dialog";
import { TimeCatalog } from "./catalog";

const hooks = vi.hoisted(() => ({
  useTimeCatalog: vi.fn(),
  useTimeCatalogMutation: vi.fn(),
  useCatalogTrashPreview: vi.fn(),
}));
vi.mock("@/hooks/use-time-trash", () => ({
  useCatalogTrashPreview: hooks.useCatalogTrashPreview,
}));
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
const project: CatalogProject = {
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
const root: CatalogDirection = {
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
const goal: CatalogGoal = {
  id: "g1",
  project_id: "p1",
  title: "Finish list",
  week_start: weekStart,
  completed_at: null,
  period_closed_at: null,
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
  teams: [
    { id: "t1", key: "HOME", name: "Home", color_index: 0, archived_at: null as string | null },
  ],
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
    initialWeek?: string;
    onShowTasks?: React.ComponentProps<typeof TimeCatalog>["onShowTasks"];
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
  const onOpenTrash = vi.fn();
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
      <TimeCatalog
        data={data as never}
        initialWeek={options.initialWeek}
        onShowTasks={options.onShowTasks}
        onOpenTrash={onOpenTrash}
      />
    </NextIntlClientProvider>,
  );
  return { user, mutateAsync, reset, onOpenTrash, ...rendered };
}

beforeEach(() => {
  hooks.useTimeCatalog.mockReset();
  hooks.useTimeCatalogMutation.mockReset();
  hooks.useCatalogTrashPreview.mockReturnValue({
    data: { directions: 0, goals: 0, tasks: 0, openTasks: 0 },
  });
});

function openActions(name: string) {
  fireEvent.keyDown(screen.getByRole("button", { name: `Actions for ${name}` }), {
    key: "Enter",
  });
}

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
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getByText("Home")).toBeVisible();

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

  it("moves a direction between parents and excludes it and its descendants as targets", async () => {
    const work = { ...root, id: "d3", name: "Work", sort_order: 1 };
    const plumbing = { ...child, id: "d4", parent_id: "d2", name: "Plumbing" };
    const { user, mutateAsync } = show({ catalog: { directions: [root, child, work, plumbing] } });
    await user.click(screen.getByRole("button", { name: /AtlasPRJ-1/ }));
    await user.click(screen.getByRole("button", { name: "Actions for Repairs" }));
    await user.click(screen.getByRole("menuitem", { name: "Move…" }));
    const dialog = within(screen.getByRole("dialog"));
    const parentPicker = dialog.getByLabelText("Parent direction");
    expect(within(parentPicker).getByRole("option", { name: "Home" })).toBeInTheDocument();
    expect(within(parentPicker).getByRole("option", { name: "Work" })).toBeInTheDocument();
    expect(within(parentPicker).queryByRole("option", { name: "Repairs" })).not.toBeInTheDocument();
    expect(
      within(parentPicker).queryByRole("option", { name: "Plumbing" }),
    ).not.toBeInTheDocument();
    await user.selectOptions(parentPicker, "d3");
    await user.click(dialog.getByRole("button", { name: "Move…" }));
    expect(mutateAsync).toHaveBeenCalledWith({
      type: "moveDirection",
      id: "d2",
      revision: 1,
      projectId: "p1",
      parentId: "d3",
    });
  });

  it("shows a closed branch separately and reopens it without closing its child", async () => {
    const closedRoot = { ...root, closed_at: "2026-12-01T00:00:00Z" };
    const { user, mutateAsync } = show({ catalog: { directions: [closedRoot, child] } });
    await user.click(screen.getByRole("button", { name: /AtlasPRJ-1/ }));
    const closedGroup = screen.getByText("Closed directions");
    expect(screen.getByText("Home")).not.toBeVisible();
    await user.click(closedGroup);
    expect(screen.getByText("Home")).toBeVisible();
    expect(screen.getByText("Repairs")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Actions for Home" }));
    await user.click(screen.getByRole("menuitem", { name: "Reopen" }));
    expect(mutateAsync).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "edit",
        kind: "direction",
        id: "d1",
        patch: { closed: false },
      }),
    );
  });

  it("allows inside drag and drop to nest directions", async () => {
    const work = { ...root, id: "d3", name: "Work", sort_order: 1 };
    const { user, mutateAsync } = show({ catalog: { directions: [root, child, work] } });
    await user.click(screen.getByRole("button", { name: /AtlasPRJ-1/ }));
    const sourceRow = screen.getByText("Home").closest("li");
    const targetRow = screen.getByText("Work").closest("li")?.querySelector(":scope > div");
    const handle = sourceRow?.querySelector('[draggable="true"]');
    expect(handle).not.toBeNull();
    expect(targetRow).not.toBeNull();
    vi.spyOn(targetRow as HTMLElement, "getBoundingClientRect").mockReturnValue({
      top: 0,
      bottom: 100,
      left: 0,
      right: 100,
      width: 100,
      height: 100,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });
    const dataTransfer = {
      setData: vi.fn(),
      getData: vi.fn(() => "d1"),
      effectAllowed: "none",
      dropEffect: "none",
    };
    fireEvent.dragStart(handle as HTMLElement, { dataTransfer });
    const dragOver = createEvent.dragOver(targetRow as HTMLElement, { dataTransfer });
    Object.defineProperty(dragOver, "clientY", { value: 50 });
    fireEvent(targetRow as HTMLElement, dragOver);
    const drop = createEvent.drop(targetRow as HTMLElement, { dataTransfer });
    Object.defineProperty(drop, "clientY", { value: 50 });
    fireEvent(targetRow as HTMLElement, drop);
    expect(mutateAsync).toHaveBeenCalledWith({
      type: "moveDirection",
      id: "d1",
      revision: 1,
      projectId: "p1",
      parentId: "d3",
      beforeId: undefined,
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
    const goalCheckbox = screen.getByRole("checkbox");
    expect(goalCheckbox).not.toBeChecked();
    await user.click(goalCheckbox);
    expect(mutateAsync).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "edit",
        kind: "goal",
        id: "g1",
        revision: 1,
        patch: { completed: true },
      }),
    );
    expect(screen.getByText("Finish list")).toBeVisible();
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

  it("switches weeks and edits a weekly goal title and week", async () => {
    const nextWeek = mondayFor(weekStart, 7);
    const nextGoal = { ...goal, id: "g2", title: "Next sprint", week_start: nextWeek };
    const { user, mutateAsync } = show({ catalog: { goals: [goal, nextGoal] } });
    await user.click(screen.getByRole("button", { name: /AtlasPRJ-1/ }));
    expect(screen.getByText("Finish list")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Next week" }));
    expect(screen.getByText("Next sprint")).toBeVisible();
    expect(screen.queryByText("Finish list")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Actions for Next sprint" }));
    await user.click(screen.getByRole("menuitem", { name: "Edit" }));
    const dialog = within(screen.getByRole("dialog"));
    await user.clear(dialog.getByLabelText("Goal title"));
    await user.type(dialog.getByLabelText("Goal title"), "Ready to ship");
    fireEvent.change(dialog.getByLabelText("Week starts on"), { target: { value: weekStart } });
    await user.click(dialog.getByRole("button", { name: "Save" }));
    expect(mutateAsync).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "edit",
        kind: "goal",
        id: "g2",
        revision: 1,
        patch: { title: "Ready to ship", week_start: weekStart },
      }),
    );
  });

  it("edits project appearance and name together", async () => {
    const { user, mutateAsync } = show();
    await user.click(screen.getByRole("button", { name: "Actions for Atlas" }));
    await user.click(screen.getByRole("menuitem", { name: "Edit" }));
    const dialog = within(screen.getByRole("dialog"));
    await user.clear(dialog.getByLabelText("Project name"));
    await user.type(dialog.getByLabelText("Project name"), "Orion");
    await user.selectOptions(dialog.getByLabelText("Color"), "3");
    await user.selectOptions(dialog.getByLabelText("Icon"), "heart");
    expect(dialog.getByLabelText("Project name")).toHaveValue("Orion");
    expect(dialog.getByLabelText("Color")).toHaveValue("3");
    expect(dialog.getByLabelText("Icon")).toHaveValue("heart");
    await user.click(dialog.getByRole("button", { name: "Save" }));
    expect(mutateAsync).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "edit",
        kind: "project",
        id: "p1",
        patch: { name: "Orion", color_index: 3, icon: "heart" },
      }),
    );
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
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
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Cancel" }));
    expect(mutateAsync).toHaveBeenCalledTimes(1);
    await user.click(screen.getByRole("button", { name: "Actions for Atlas" }));
    await user.click(screen.getByRole("menuitem", { name: "Move to trash" }));
    await user.click(
      within(screen.getByRole("dialog")).getByRole("button", { name: "Move to trash" }),
    );
    expect(mutateAsync).toHaveBeenLastCalledWith(
      expect.objectContaining({ type: "trash", kind: "project", id: "p1", revision: 1 }),
    );
  });

  it("opens the shared trash from projects and the weekly goals section", async () => {
    const { user, onOpenTrash } = show();
    expect(screen.queryByRole("button", { name: "Deleted weekly goals" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /^Trash$/ }));
    expect(onOpenTrash).toHaveBeenLastCalledWith(weekStart);
    await user.click(screen.getByRole("button", { name: /AtlasPRJ-1/ }));
    expect(screen.getByRole("heading", { name: "Weekly goals" })).toBeVisible();
    expect(screen.queryByRole("button", { name: /^Trash$/ })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Deleted weekly goals" }));
    expect(onOpenTrash).toHaveBeenLastCalledWith(weekStart, "goal");
  });

  it("carries the selected goal week through Trash and back to the catalog", async () => {
    const selectedWeek = "2026-01-05";
    const catalog = {
      goals: [{ ...goal, week_start: selectedWeek, completed_at: "2026-01-06T12:00:00Z" }],
    };
    const { user, onOpenTrash, unmount } = show({ catalog });
    await user.click(screen.getByRole("button", { name: /AtlasPRJ-1/ }));
    fireEvent.change(screen.getByLabelText("Week starts on"), { target: { value: selectedWeek } });
    expect(screen.getByRole("checkbox", { name: "Finish list" })).toBeChecked();
    await user.click(screen.getByRole("button", { name: "Deleted weekly goals" }));
    expect(onOpenTrash).toHaveBeenLastCalledWith(selectedWeek, "goal");
    unmount();

    const returned = show({ catalog, initialWeek: onOpenTrash.mock.lastCall?.[0] });
    await returned.user.click(screen.getByRole("button", { name: /AtlasPRJ-1/ }));
    expect(screen.getByLabelText("Week starts on")).toHaveValue(selectedWeek);
    expect(screen.getByRole("checkbox", { name: "Finish list" })).toBeChecked();
  });

  it("previews the section consequences, keeps tasks by choice and offers Undo", async () => {
    hooks.useCatalogTrashPreview.mockReturnValue({
      data: { directions: 2, goals: 1, tasks: 3, openTasks: 2 },
    });
    const { user, mutateAsync } = show();
    await user.click(screen.getByRole("button", { name: "Actions for Atlas" }));
    await user.click(screen.getByRole("menuitem", { name: "Move to trash" }));
    const dialog = within(screen.getByRole("dialog"));
    expect(dialog.getByText("2 directions · 3 tasks (2 open) · 1 weekly goal")).toBeVisible();
    await user.click(dialog.getByRole("radio", { name: "Keep the tasks" }));
    expect(dialog.getByText("Move tasks to No project.")).toBeVisible();
    await user.click(dialog.getByRole("button", { name: "Move to trash" }));
    expect(mutateAsync).toHaveBeenLastCalledWith({
      type: "trash",
      kind: "project",
      id: "p1",
      revision: 1,
      keepTasks: true,
    });
    await user.click(screen.getByRole("button", { name: "Undo" }));
    expect(mutateAsync).toHaveBeenLastCalledWith({
      type: "undoTrash",
      kind: "project",
      id: "p1",
      revision: 2,
    });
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

  it.each([
    { ...member, kind: "agent" },
    { ...member, role: "guest" },
  ])("lets $kind/$role read the catalog without editing it", (me) => {
    show({ data: { me } });

    expect(screen.getByRole("button", { name: /AtlasPRJ-1/ })).toBeVisible();
    expect(screen.queryByRole("button", { name: "New project" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Actions for Atlas" })).not.toBeInTheDocument();
  });

  it("does not grant edit access through archived teams or another member's membership", () => {
    const remoteProject = { ...project, id: "p2", number: 2, name: "Studio" };
    show({
      data: {
        teams: [
          { ...defaultData.teams[0], archived_at: "2026-12-01T10:00:00Z" },
          { ...defaultData.teams[0], id: "t2", key: "STU", name: "Studio" },
        ],
        links: [
          ...defaultData.links,
          { member_id: "other", team_id: "t2", team_role: "team_admin" },
        ],
      },
      catalog: {
        projects: [project, remoteProject],
        teams: [
          { project_id: "p1", team_id: "t1" },
          { project_id: "p2", team_id: "t2" },
        ],
      },
    });

    expect(screen.getByRole("button", { name: /AtlasPRJ-1/ })).toBeVisible();
    expect(screen.getByRole("button", { name: /StudioPRJ-2/ })).toBeVisible();
    expect(screen.queryByRole("button", { name: "New project" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Actions for Atlas" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Actions for Studio" })).not.toBeInTheDocument();
  });

  it("shows only the active project's current goals and directions", () => {
    const deletedAt = "2026-12-01T10:00:00Z";
    const remote = { ...project, id: "p2", number: 2, name: "Studio" };
    show({
      catalog: {
        projects: [
          project,
          remote,
          { ...project, id: "p3", name: "Deleted project", deleted_at: deletedAt },
        ],
        directions: [
          root,
          { ...root, id: "remote", name: "Remote direction", project_id: "p2" },
          { ...root, id: "deleted", name: "Deleted direction", deleted_at: deletedAt },
        ],
        goals: [
          { ...goal, completed_at: `${weekStart}T12:00:00Z` },
          { ...goal, id: "remote", title: "Remote goal", project_id: "p2" },
          { ...goal, id: "deleted", title: "Deleted goal", deleted_at: deletedAt },
        ],
      },
    });

    expect(screen.queryByText("Deleted project")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /AtlasPRJ-1/ }));

    expect(screen.getByText("Home")).toBeVisible();
    expect(screen.queryByText("Remote direction")).not.toBeInTheDocument();
    expect(screen.queryByText("Deleted direction")).not.toBeInTheDocument();
    expect(screen.getByRole("checkbox", { name: "Finish list" })).toBeChecked();
    expect(screen.queryByText("Remote goal")).not.toBeInTheDocument();
    expect(screen.queryByText("Deleted goal")).not.toBeInTheDocument();
  });

  it("creates tasks through open directions and removes that action for descendants of closed directions", () => {
    const onShowTasks = vi.fn();
    const closed = {
      ...root,
      id: "closed",
      name: "Winter work",
      closed_at: "2026-12-01T10:00:00Z",
    };
    const descendant = { ...child, id: "frozen", parent_id: closed.id, name: "Frozen repairs" };
    show({ catalog: { directions: [root, child, closed, descendant] }, onShowTasks });
    fireEvent.click(screen.getByRole("button", { name: /AtlasPRJ-1/ }));
    openActions("Repairs");
    fireEvent.click(screen.getByRole("menuitem", { name: "New task" }));
    expect(onShowTasks).toHaveBeenCalledExactlyOnceWith("p1", true, "d2");

    fireEvent.click(screen.getByText("Closed directions"));
    openActions("Frozen repairs");
    expect(screen.queryByRole("menuitem", { name: "New task" })).not.toBeInTheDocument();
    expect(screen.queryByRole("menuitem", { name: "Move down" })).not.toBeInTheDocument();
  });

  it("moves a direction down relative to its following sibling and omits impossible moves", () => {
    const middle = { ...root, id: "middle", name: "Middle", sort_order: 1 };
    const last = { ...root, id: "last", name: "Last", sort_order: 2 };
    const { mutateAsync } = show({ catalog: { directions: [root, middle, last] } });
    fireEvent.click(screen.getByRole("button", { name: /AtlasPRJ-1/ }));
    openActions("Home");
    expect(screen.queryByRole("menuitem", { name: "Move up" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("menuitem", { name: "Move down" }));

    expect(mutateAsync).toHaveBeenCalledExactlyOnceWith({
      type: "moveDirection",
      id: "d1",
      revision: 1,
      projectId: "p1",
      parentId: undefined,
      beforeId: "last",
    });
    openActions("Last");
    expect(screen.queryByRole("menuitem", { name: "Move down" })).not.toBeInTheDocument();
  });
});
