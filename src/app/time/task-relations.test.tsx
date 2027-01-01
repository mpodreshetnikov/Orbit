import React, { type ComponentProps, type ReactNode } from "react";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { beforeEach, expect, it, vi } from "vitest";
import type { TaskLabel, TaskRelation } from "@/hooks/use-time-task-features";
import type { TimeTask } from "@/hooks/use-time-tasks";
import messages from "@/messages/en.json";
import { io, json, replies, resetTimeServer, setup } from "../../../test/utils/web/time-hooks";
import { type SaveTaskFeature, TaskLabelManager, TaskLabels } from "./task-labels";
import {
  type TaskLinkChoice,
  TaskLinkPicker,
  TaskParentPicker,
  TaskRelations,
} from "./task-relations";

vi.mock("@/lib/supabase", async () => {
  const { createTimeClientModule } = await import("../../../test/utils/web/time-hooks");
  return createTimeClientModule();
});

const t = messages.time.task;
const common = messages.common;
const task: TimeTask = {
  id: "anchor",
  title: "Ship release",
  revision: 5,
  team_id: "team",
  number: 1,
  state_id: "todo",
  project_id: null,
  direction_id: null,
  parent_task_id: null,
  assignee_member_id: null,
  creator_member_id: "member",
  delegate_member_id: null,
  priority: 2,
  estimate: null,
  due_date: null,
  sort_order: 0,
  archived_at: null,
  completed_at: null,
  canceled_at: null,
  created_at: "2026-09-07T08:00:00Z",
  updated_at: "2026-09-07T08:00:00Z",
};
const choice = (id: string, title: string, editable = true): TaskLinkChoice => ({
  task: { ...task, id, title, revision: 8 },
  identifier: "T-" + id,
  aliases: [],
  editable,
});
const peer = { ...choice("peer", "Prepare release"), aliases: ["PREVIOUS"], context: "Design" };
const locked = choice("locked", "Review proposal", false);

function show(ui: ReactNode) {
  const { wrapper: Provider } = setup();
  return render(ui, {
    wrapper: ({ children }) => (
      <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
        <Provider>{children}</Provider>
      </NextIntlClientProvider>
    ),
  });
}

const click = (name: string | RegExp) => fireEvent.click(screen.getByRole("button", { name }));
const change = (role: string, name: string, value: string) =>
  fireEvent.change(screen.getByRole(role, { name }), { target: { value } });
const open = () => click(t.addRelation);
const search = (value: string) => change("searchbox", t.findTask, value);
const link = () => screen.getByRole("button", { name: t.linkTask });
const relationProps = (overrides: Partial<ComponentProps<typeof TaskRelations>> = {}) => ({
  workspaceId: "workspace",
  task,
  choices: [peer, locked, { ...choice(task.id, task.title), task }],
  relations: [],
  editable: true,
  busy: false,
  offline: false,
  error: null,
  save: vi.fn<SaveTaskFeature>().mockResolvedValue(true),
  openTask: vi.fn(),
  ...overrides,
});

beforeEach(() => {
  resetTimeServer();
  replies["rpc/time_find_task"] = json(null);
});

it("ranks exact aliases and IDs ahead of title matches and caps the results", () => {
  const select = vi.fn();
  const partial = choice("partial", "Previous design for peer");
  show(
    <TaskLinkPicker
      workspaceId="workspace"
      selected={peer.task.id}
      select={select}
      choices={[
        partial,
        peer,
        ...Array.from({ length: 12 }, (_, i) => choice(String(i), "Task " + i)),
      ]}
    />,
  );
  expect(screen.getAllByRole("button")).toHaveLength(12);
  expect(screen.getByText(t.refineTaskSearch)).toBeVisible();
  search("  previous  ");
  expect(screen.getAllByRole("button").map((button) => button.textContent)).toEqual([
    "T-peerPrepare releaseDesign",
    "T-partialPrevious design for peer",
  ]);
  expect(screen.getByRole("button", { name: /Prepare release/ })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  expect(screen.getByText("Design", { exact: true })).toHaveClass("block");
  search("peer");
  click(/Prepare release/);
  expect(select.mock.calls).toEqual([[undefined], [undefined], ["peer"]]);
  search("missing");
  expect(screen.getByRole("status")).toHaveTextContent(t.noMatchingTasks);
});

it("keeps a pasted task ID ahead of a title that merely contains it", () => {
  const id = "550e8400-e29b-41d4-a716-446655440000";
  const exact = { ...choice(id, "Inspect build"), identifier: "WORK-7" };
  const titleMatch = choice("doc", `Notes on ${id}`);
  const select = vi.fn();
  show(<TaskLinkPicker workspaceId="workspace" choices={[titleMatch, exact]} select={select} />);

  search(id);

  const buttons = screen.getAllByRole("button");
  expect(buttons.map((button) => button.textContent)).toEqual([
    "WORK-7Inspect build",
    `T-docNotes on ${id}`,
  ]);
  fireEvent.click(buttons[0]);
  expect(select.mock.calls).toEqual([[undefined], [id]]);
});

it("shows pending exact-reference lookup, then offers the task returned by the server", async () => {
  let finish!: (response: Response) => void;
  io.fetch.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  const select = vi.fn();
  show(<TaskLinkPicker workspaceId="workspace" choices={[peer]} select={select} />);
  search("OLD-77");
  expect(await screen.findByText(common.loading)).toHaveAttribute("role", "status");
  await act(async () => finish(Response.json(peer.task.id)));
  const match = await screen.findByRole("button", { name: /Prepare release/ });
  fireEvent.click(match);
  expect(select.mock.calls).toEqual([[undefined], [peer.task.id]]);
});

it("shows both relation directions and limits removal to editable linked tasks", () => {
  const make = (id: string, type: TaskRelation["type"], from: string, to: string) => ({
    id,
    type,
    task_id: from,
    related_task_id: to,
  });
  const relations = [
    make("out", "blocks", task.id, "peer"),
    make("in", "blocks", "locked", task.id),
    make("dup", "duplicate", "peer", task.id),
    make("out-dup", "duplicate", task.id, "peer"),
    make("related", "related", task.id, "peer"),
    make("outside", "related", "peer", "locked"),
    make("unavailable", "related", task.id, "missing"),
  ];
  const props = relationProps({ relations });
  const { rerender } = show(<TaskRelations {...props} />);
  expect(screen.getAllByRole("listitem")).toHaveLength(5);
  for (const mode of Object.values(t.relation)) {
    expect(screen.getByText(mode, { exact: true })).toBeVisible();
  }
  click(/Blocked by.*Review proposal/);
  expect(props.openTask).toHaveBeenCalledWith("locked");
  expect(
    screen.queryByRole("button", { name: "Remove relation T-locked" }),
  ).not.toBeInTheDocument();
  fireEvent.click(screen.getAllByRole("button", { name: "Remove relation T-peer" })[0]);
  expect(props.save).toHaveBeenCalledWith({
    type: "removeRelation",
    taskId: task.id,
    revision: 5,
    relationId: "out",
  });
  rerender(<TaskRelations {...props} offline />);
  expect(screen.getByRole("button", { name: t.addRelation })).toBeDisabled();
  expect(screen.getAllByRole("button", { name: "Remove relation T-peer" })[0]).toBeDisabled();
  rerender(<TaskRelations {...props} editable={false} />);
  expect(screen.queryByRole("button", { name: t.addRelation })).not.toBeInTheDocument();
});

it("links a blocker from its own revision and preserves the dialog after a failed save", async () => {
  const save = vi.fn<SaveTaskFeature>().mockResolvedValueOnce(false).mockResolvedValue(true);
  const props = relationProps({ save, error: "Revision changed" });
  const { rerender } = show(<TaskRelations {...props} />);
  open();
  expect(screen.getByRole("alert")).toHaveTextContent("Revision changed");
  expect(link()).toBeDisabled();
  expect(
    screen.queryByRole("button", { name: /Ship release|Review proposal/ }),
  ).not.toBeInTheDocument();
  change("combobox", t.relationType, "blockedBy");
  click(/Prepare release/);
  rerender(<TaskRelations {...props} busy />);
  expect(link()).toBeDisabled();
  fireEvent.keyDown(document, { key: "Escape" });
  expect(screen.getByRole("dialog")).toBeVisible();
  rerender(<TaskRelations {...props} />);
  fireEvent.click(link());
  await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
  expect(screen.getByRole("dialog")).toBeVisible();
  fireEvent.click(link());
  await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  expect(save.mock.calls).toEqual(
    Array.from({ length: 2 }, () => [
      {
        type: "addRelation",
        taskId: "peer",
        revision: 8,
        relatedId: task.id,
        relation: "blocks",
      },
    ]),
  );
  open();
  expect(screen.getByRole("combobox", { name: t.relationType })).toHaveValue("related");
  click(common.cancel);
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
});

it("dismisses a parent choice on Escape without moving the task", () => {
  const close = vi.fn();
  const save = vi.fn();
  show(
    <TaskParentPicker
      workspaceId="w"
      choices={[peer]}
      busy={false}
      error={null}
      close={close}
      save={save}
    />,
  );
  click(/Prepare release/);
  expect(screen.getByRole("button", { name: t.confirmParent })).toBeEnabled();
  fireEvent.keyDown(document, { key: "Escape" });
  expect(close).toHaveBeenCalledOnce();
  expect(save).not.toHaveBeenCalled();
});

it("requires a parent still present in the picker and closes only after a successful save", async () => {
  const close = vi.fn();
  const save = vi
    .fn<(id: string) => Promise<boolean>>()
    .mockResolvedValueOnce(false)
    .mockResolvedValue(true);
  const props = {
    workspaceId: "workspace",
    choices: [peer],
    busy: false,
    error: null,
    close,
    save,
  };
  const getConfirm = () => screen.getByRole("button", { name: t.confirmParent });
  const { rerender } = show(<TaskParentPicker {...props} />);
  expect(getConfirm()).toBeDisabled();
  click(/Prepare release/);
  rerender(<TaskParentPicker {...props} busy />);
  expect(getConfirm()).toBeDisabled();
  expect(screen.getByRole("button", { name: common.cancel })).toBeDisabled();
  fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
  expect(close).not.toHaveBeenCalled();
  rerender(<TaskParentPicker {...props} choices={[]} busy error="Could not move" />);
  expect(screen.getByRole("alert")).toHaveTextContent("Could not move");
  expect(getConfirm()).toBeDisabled();
  rerender(<TaskParentPicker {...props} choices={[]} />);
  expect(getConfirm()).toBeDisabled();
  rerender(<TaskParentPicker {...props} />);
  await act(async () => fireEvent.click(getConfirm()));
  expect(close).not.toHaveBeenCalled();
  await act(async () => fireEvent.click(getConfirm()));
  expect(save.mock.calls).toEqual([["peer"], ["peer"]]);
  expect(close).toHaveBeenCalledTimes(1);
});

const label = (id: string, name: string, patch: Partial<TaskLabel> = {}): TaskLabel => ({
  id,
  name,
  team_id: null,
  parent_label_id: null,
  archived_at: null,
  is_group: false,
  revision: 2,
  color: "#0d9488",
  ...patch,
});
const group = label("group", "Priority", { is_group: true });
const high = label("high", "High", { parent_label_id: group.id });
const normal = label("normal", "Normal", { parent_label_id: group.id });
const archived = label("old", "Old", { archived_at: "2026-09-07", team_id: "team" });
const plain = label("plain", "Workshop", { team_id: "team" });

it("filters label choices by team, activity, assignment and occupied group", () => {
  const onChange = vi.fn();
  const unknown = label("unknown", "Unsorted", { parent_label_id: "missing" });
  const foreign = label("foreign", "Foreign", { team_id: "other" });
  const existing = label("existing", "Seedlings");
  const labels = [group, high, normal, archived, plain, unknown, foreign, existing];
  const props = {
    labels,
    assigned: [high, existing],
    teamId: "team",
    editable: true,
    onChange,
    scope: (item: TaskLabel) => (item.team_id ? "Team" : "Workspace"),
  };
  const { rerender } = show(<TaskLabels {...props} />);
  const options = within(screen.getByRole("combobox", { name: t.assignLabel }));
  expect(options.getAllByRole("option").map((option) => option.textContent)).toEqual([
    t.chooseLabel,
    "Priority · Normal · Workspace",
    "Workshop · Team",
    "Label group · Unsorted · Workspace",
  ]);
  expect(options.getByRole("option", { name: /Normal/ })).toBeDisabled();
  expect(options.getByRole("option", { name: "Workshop · Team" })).toBeEnabled();
  expect(options.getByRole("option", { name: "Label group · Unsorted · Workspace" })).toBeEnabled();
  change("combobox", t.assignLabel, "plain");
  click("Remove label High");
  expect(onChange.mock.calls).toEqual([
    ["plain", true],
    ["high", false],
  ]);
  rerender(<TaskLabels {...props} editable={false} />);
  expect(screen.queryByRole("button", { name: "Remove label High" })).not.toBeInTheDocument();
  rerender(<TaskLabels {...props} labels={[group]} assigned={[]} />);
  expect(screen.getByText(t.noLabels)).toBeVisible();
  expect(screen.queryByRole("combobox", { name: t.assignLabel })).not.toBeInTheDocument();
});

it("creates scoped labels, resets the previous parent, and archives or restores by revision", async () => {
  const save = vi.fn<SaveTaskFeature>().mockResolvedValueOnce(false).mockResolvedValue(true);
  const props = {
    labels: [group, archived, plain],
    scopes: [
      { id: "", name: "Workspace" },
      { id: "team", name: "Team" },
    ],
    busy: false,
    offline: false,
    error: null,
    close: vi.fn(),
    save,
  };
  const { rerender } = show(<TaskLabelManager {...props} error="Try again" />);
  expect(screen.getByRole("alert")).toHaveTextContent("Try again");
  click(t.newLabel);
  change("combobox", t.parentLabelGroup, "group");
  change("textbox", t.labelName, "  Draft ");
  await act(async () => click(t.create));
  expect(screen.getByRole("textbox", { name: t.labelName })).toHaveValue("  Draft ");
  change("combobox", t.labelScope, "team");
  expect(screen.queryByRole("combobox", { name: t.parentLabelGroup })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("checkbox", { name: t.labelGroup }));
  await act(async () => click(t.create));
  expect(screen.queryByRole("textbox", { name: t.labelName })).not.toBeInTheDocument();
  click("Archive label Workshop");
  click("Restore label Old");
  const created = { type: "createLabel", name: "Draft", color: "#0d9488" };
  expect(save.mock.calls.flat()).toEqual([
    { ...created, teamId: undefined, parentId: "group", group: false },
    { ...created, teamId: "team", parentId: undefined, group: true },
    { type: "archiveLabel", labelId: "plain", revision: 2, archived: true },
    { type: "archiveLabel", labelId: "old", revision: 2, archived: false },
  ]);
  rerender(<TaskLabelManager {...props} offline labels={[]} />);
  expect(screen.getByText(t.noLabels)).toBeVisible();
  expect(screen.getByRole("button", { name: t.newLabel })).toBeDisabled();
});

it("ranks a task resolved by reference ahead of a title-only match", async () => {
  replies["rpc/time_find_task"] = json(peer.task.id);
  const titleMatch = choice("other", "Notes about REF-77");
  const select = vi.fn();
  show(
    <TaskLinkPicker
      workspaceId="workspace"
      choices={[titleMatch, peer]}
      selected={titleMatch.task.id}
      select={select}
    />,
  );
  expect(screen.queryByText(t.refineTaskSearch)).not.toBeInTheDocument();
  search("REF-77");

  await screen.findByRole("button", { name: /Prepare release/ });
  const result = screen.getAllByRole("button");
  expect(result.map((button) => button.textContent)).toEqual([
    "T-peerPrepare releaseDesign",
    "T-otherNotes about REF-77",
  ]);
  expect(result[0]).toHaveAttribute("aria-pressed", "false");
  click(/Prepare release/);
  expect(select.mock.calls).toEqual([[undefined], [peer.task.id]]);
});

it("keeps an open relation picker from saving after editability or connectivity changes", () => {
  const props = relationProps();
  const { rerender } = show(<TaskRelations {...props} />);
  expect(screen.getByText(t.noRelations)).toBeVisible();
  open();
  click(/Prepare release/);
  expect(link()).toBeEnabled();

  rerender(<TaskRelations {...props} editable={false} />);
  expect(link()).toBeDisabled();
  fireEvent.click(link());
  expect(props.save).not.toHaveBeenCalled();

  rerender(<TaskRelations {...props} offline />);
  expect(link()).toBeDisabled();
  fireEvent.click(link());
  expect(props.save).not.toHaveBeenCalled();

  rerender(<TaskRelations {...props} choices={[locked]} />);
  expect(link()).toBeDisabled();
  fireEvent.keyDown(document, { key: "Escape" });
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
});

it("shows scope on assigned labels and keeps the configured label color", () => {
  show(
    <TaskLabels
      labels={[high, plain]}
      assigned={[high, plain]}
      teamId="team"
      editable={false}
      onChange={vi.fn()}
      scope={(label) => (label.id === plain.id ? "Home" : "")}
    />,
  );
  const scoped = screen.getByTitle("Workshop · Home");
  expect(within(scoped).getByText("· Home")).toBeVisible();
  expect(scoped.querySelector("[aria-hidden='true']")).toHaveStyle({
    backgroundColor: plain.color,
  });
  expect(screen.getByTitle("High")).toHaveTextContent("High");
  expect(screen.queryByRole("button", { name: /Remove/ })).toBeNull();
});

it("protects label submission when a scope disappears or the editor becomes unavailable", () => {
  const save = vi.fn<SaveTaskFeature>().mockResolvedValue(true);
  const props = {
    labels: [group],
    scopes: [{ id: "", name: "Workspace" }],
    busy: false,
    offline: false,
    error: null,
    close: vi.fn(),
    save,
  };
  const { rerender } = show(<TaskLabelManager {...props} />);
  click(t.newLabel);
  const input = screen.getByRole("textbox", { name: t.labelName }) as HTMLInputElement;
  if (!input.form) throw new Error("Missing label form");
  const form = input.form;
  fireEvent.change(input, { target: { value: "  " } });
  fireEvent.submit(form);
  expect(save).not.toHaveBeenCalled();

  fireEvent.change(input, { target: { value: "New label" } });
  rerender(<TaskLabelManager {...props} scopes={[]} />);
  fireEvent.submit(form);
  rerender(<TaskLabelManager {...props} offline />);
  expect(screen.getByRole("button", { name: t.create })).toBeDisabled();
  fireEvent.submit(form);
  rerender(<TaskLabelManager {...props} busy />);
  expect(screen.getByRole("button", { name: t.saving })).toBeDisabled();
  fireEvent.submit(form);
  fireEvent.keyDown(input, { key: "Escape" });
  expect(props.close).not.toHaveBeenCalled();
  expect(input).toHaveValue("New label");

  expect(save).not.toHaveBeenCalled();
  rerender(<TaskLabelManager {...props} />);
  click(common.cancel);
  expect(screen.queryByRole("textbox", { name: t.labelName })).not.toBeInTheDocument();
  fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
  expect(props.close).toHaveBeenCalledOnce();
});

it("does not nest a label group under a previously selected parent and resets the group toggle", async () => {
  const save = vi.fn<SaveTaskFeature>().mockResolvedValue(true);
  show(
    <TaskLabelManager
      labels={[group]}
      scopes={[{ id: "", name: "Workspace" }]}
      busy={false}
      offline={false}
      error={null}
      close={vi.fn()}
      save={save}
    />,
  );
  click(t.newLabel);
  change("combobox", t.parentLabelGroup, group.id);
  fireEvent.click(screen.getByRole("checkbox", { name: t.labelGroup }));
  change("textbox", t.labelName, "New group");
  await act(async () => click(t.create));

  expect(save).toHaveBeenCalledExactlyOnceWith({
    type: "createLabel",
    name: "New group",
    color: "#0d9488",
    teamId: undefined,
    parentId: undefined,
    group: true,
  });
  click(t.newLabel);
  expect(screen.getByRole("checkbox", { name: t.labelGroup })).not.toBeChecked();
  expect(screen.getByRole("combobox", { name: t.parentLabelGroup })).toHaveValue("");
});

it("marks only the relevant label rows and keeps them read-only while busy, offline, or outside the current scopes", () => {
  const teamGroup = { ...group, team_id: "team" };
  const save = vi.fn<SaveTaskFeature>().mockResolvedValue(true);
  const props = {
    labels: [teamGroup, archived, plain, high],
    scopes: [
      { id: "team", name: "Team" },
      { id: "", name: "Workspace" },
    ],
    busy: false,
    offline: false,
    error: null,
    close: vi.fn(),
    save,
  };
  const { rerender } = show(<TaskLabelManager {...props} />);
  const labelScope = screen.getByRole("combobox", { name: t.labelScope });
  expect(labelScope).toHaveValue("team");
  const [priorityRow, oldRow, workshopRow] = screen
    .getAllByRole("listitem")
    .map((row) => within(row));
  expect(priorityRow.getByText(t.labelGroup, { exact: true })).toBeVisible();
  expect(oldRow.getByText(t.views.archive, { exact: true })).toBeVisible();
  expect(priorityRow.queryByText(t.views.archive, { exact: true })).not.toBeInTheDocument();
  expect(oldRow.queryByText(t.labelGroup, { exact: true })).not.toBeInTheDocument();
  expect(workshopRow.queryByText(t.labelGroup, { exact: true })).not.toBeInTheDocument();
  expect(workshopRow.queryByText(t.views.archive, { exact: true })).not.toBeInTheDocument();
  const archive = () => screen.getByRole("button", { name: "Archive label Workshop" });
  const restore = () => screen.getByRole("button", { name: "Restore label Old" });
  expect(archive()).toBeEnabled();
  expect(restore()).toBeEnabled();

  for (const change of [
    { busy: true },
    { offline: true },
    { scopes: [{ id: "", name: "Workspace" }] },
  ]) {
    rerender(<TaskLabelManager {...props} {...change} />);
    expect(archive()).toBeDisabled();
    expect(restore()).toBeDisabled();
    expect(screen.getByRole("button", { name: t.newLabel })).toBeDisabled();
    fireEvent.click(archive());
    fireEvent.click(restore());
  }
  expect(save).not.toHaveBeenCalled();
});
