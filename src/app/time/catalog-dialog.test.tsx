import React, { type ComponentProps } from "react";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { TimeCatalogAction } from "@/hooks/use-time-catalog";
import messages from "@/messages/en.json";
import { CatalogDialog, type CatalogDialogState, type CatalogItem } from "./catalog-dialog";

const preview = vi.hoisted(() => vi.fn());
vi.mock("@/hooks/use-time-trash", () => ({ useCatalogTrashPreview: preview }));

const labels = messages.time.catalog;
const trash = messages.time.trash;
const direction: Extract<CatalogItem, { kind: "direction" }> = {
  kind: "direction",
  id: "direction",
  revision: 3,
  name: "Existing direction",
  deletedAt: null,
  projectId: "old",
  parentId: "old-parent",
  closed: false,
  color: 2,
};
const goal: Extract<CatalogItem, { kind: "goal" }> = {
  kind: "goal",
  id: "goal",
  revision: 4,
  name: "Weekly goal",
  deletedAt: null,
  projectId: "old",
  weekStart: "2028-02-28",
  completed: false,
};
const projects = [
  { id: "first", name: "Available project" },
  { id: "other", name: "Other project" },
];
const parents = [
  { id: "first-parent", name: "First parent", projectId: "first" },
  { id: "other-parent", name: "Other parent", projectId: "other" },
];

function show(
  state: CatalogDialogState,
  overrides: Partial<ComponentProps<typeof CatalogDialog>> = {},
) {
  const close = vi.fn();
  const save = vi.fn(async (_action: TimeCatalogAction) => true);
  const props: ComponentProps<typeof CatalogDialog> = {
    state,
    workspaceId: "workspace",
    teams: [{ id: "team", name: "Home" }],
    projects,
    parents,
    busy: false,
    error: null,
    close,
    save,
    ...overrides,
  };
  const display = (next = props) => (
    <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
      <CatalogDialog {...next} />
    </NextIntlClientProvider>
  );
  const view = render(display());
  return {
    close,
    save,
    update(next: Partial<ComponentProps<typeof CatalogDialog>> = {}) {
      view.rerender(display({ ...props, ...next }));
    },
  };
}

beforeEach(() => {
  preview.mockReset().mockReturnValue({});
});

describe("catalog dialogs", () => {
  it("falls back to an eligible destination and resets the parent on a project change", async () => {
    const { save, close } = show({ type: "move", item: direction });
    const project = screen.getByRole("combobox", { name: labels.targetProject });
    const parent = screen.getByRole("combobox", { name: labels.parentDirection });
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    expect(screen.getByRole("dialog")).toHaveAccessibleDescription(direction.name);
    expect(project).toHaveValue("first");
    expect(parent).toHaveValue("");
    expect(within(parent).queryByRole("option", { name: "Other parent" })).not.toBeInTheDocument();

    fireEvent.change(parent, { target: { value: "first-parent" } });
    fireEvent.change(project, { target: { value: "other" } });
    expect(parent).toHaveValue("");
    expect(within(parent).queryByRole("option", { name: "First parent" })).not.toBeInTheDocument();
    fireEvent.change(parent, { target: { value: "other-parent" } });
    fireEvent.click(screen.getByRole("button", { name: labels.move }));

    expect(save).toHaveBeenCalledExactlyOnceWith({
      type: "moveDirection",
      id: "direction",
      revision: 3,
      projectId: "other",
      parentId: "other-parent",
    });
    await waitFor(() => expect(close).toHaveBeenCalledOnce());
  });

  it.each([
    ["old", "first"],
    ["other", "other"],
  ])("submits the displayed destination immediately when moving from %s", (source, target) => {
    const { save } = show({ type: "move", item: { ...direction, projectId: source } });
    expect(screen.getByLabelText(labels.targetProject)).toHaveValue(target);
    expect(screen.queryByLabelText(labels.color)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: labels.move }));
    expect(save).toHaveBeenCalledExactlyOnceWith({
      type: "moveDirection",
      id: direction.id,
      revision: direction.revision,
      projectId: target,
      parentId: undefined,
    });
  });

  it("retains a valid existing parent and disables moving with no destinations", () => {
    const open = show({
      type: "move",
      item: { ...direction, projectId: "other", parentId: "other-parent" },
    });

    expect(screen.getByRole("combobox", { name: labels.targetProject })).toHaveValue("other");
    expect(screen.getByRole("combobox", { name: labels.parentDirection })).toHaveValue(
      "other-parent",
    );
    open.update({ projects: [projects[0]] });
    const move = screen.getByRole("button", { name: labels.move });
    expect(move).toBeDisabled();
    fireEvent.click(move);
    expect(open.save).not.toHaveBeenCalled();
    open.update({ projects: [] });
    expect(screen.getByRole("button", { name: labels.move })).toBeDisabled();
  });

  it("clears the non-Monday error after a correction and keeps the editor after a failed save", async () => {
    const { save, close } = show({ type: "edit", item: goal });
    save.mockResolvedValueOnce(false);
    expect(screen.getByRole("dialog", { name: labels.edit })).toHaveAccessibleDescription(
      goal.name,
    );
    const week = screen.getByLabelText(labels.weekStart);
    const saveButton = screen.getByRole("button", { name: messages.common.save });
    expect(screen.queryByRole("combobox")).not.toBeInTheDocument();
    expect(week).toHaveValue("2028-02-28");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    fireEvent.change(week, { target: { value: "2028-03-01" } });
    fireEvent.click(saveButton);
    expect(screen.getByRole("alert")).toHaveTextContent(labels.requireMonday);
    expect(save).not.toHaveBeenCalled();

    fireEvent.change(week, { target: { value: "2028-03-06" } });
    fireEvent.change(screen.getByRole("textbox", { name: labels.goalTitle }), {
      target: { value: "   Updated goal   " },
    });
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    fireEvent.click(saveButton);

    expect(save).toHaveBeenCalledExactlyOnceWith({
      type: "edit",
      kind: "goal",
      id: "goal",
      revision: 4,
      patch: { title: "Updated goal", week_start: "2028-03-06" },
    });
    await waitFor(() => expect(screen.getByRole("dialog")).toBeVisible());
    expect(close).not.toHaveBeenCalled();
  });

  it("waits for a trash preview and applies the final retention choice", () => {
    const { save, update } = show({ type: "trash", item: direction });
    const submit = screen.getByRole("button", { name: labels.trashAction });
    expect(submit).toBeDisabled();
    expect(preview).toHaveBeenLastCalledWith(
      "workspace",
      expect.objectContaining({ id: "direction" }),
    );

    preview.mockReturnValue({ data: { directions: 2, tasks: 3, openTasks: 2, goals: 4 } });
    update();

    const keep = screen.getByRole("radio", { name: trash.keepTasks });
    const together = screen.getByRole("radio", { name: trash.trashTogether });
    expect(together).toBeChecked();
    fireEvent.click(keep);
    expect(keep).toBeChecked();
    expect(screen.getByText(trash.keepDirectionTasks)).toBeVisible();
    fireEvent.click(together);
    expect(together).toBeChecked();
    expect(screen.queryByText(trash.keepDirectionTasks)).not.toBeInTheDocument();
    fireEvent.click(submit);
    expect(save).toHaveBeenCalledExactlyOnceWith({
      type: "trash",
      kind: "direction",
      id: "direction",
      revision: 3,
      keepTasks: false,
    });
  });

  it("trashes a goal without requesting section consequences", () => {
    const { save } = show({ type: "trash", item: goal });

    expect(screen.queryByLabelText(labels.weekStart)).not.toBeInTheDocument();
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    expect(preview).toHaveBeenLastCalledWith("workspace", undefined);
    expect(screen.queryByRole("radio")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: labels.trashAction }));
    expect(save).toHaveBeenCalledExactlyOnceWith({
      type: "trash",
      kind: "goal",
      id: "goal",
      revision: 4,
    });
  });
});

const project: Extract<CatalogItem, { kind: "project" }> = {
  kind: "project",
  id: "first",
  revision: 8,
  name: "Garden",
  deletedAt: null,
  number: 1,
  status: "active",
  color: 3,
  icon: "book",
};
const teams = [
  { id: "home", name: "Home" },
  { id: "work", name: "Work" },
];

describe("catalog form choices", () => {
  it("creates a project at the name limit without a team selector for a single team", () => {
    const { save } = show({ type: "createProject" });
    const name = screen.getByRole("textbox", { name: labels.projectName });
    expect(name).toHaveAttribute("maxlength", "200");
    expect(screen.queryByLabelText(labels.team)).not.toBeInTheDocument();
    expect(screen.queryByLabelText(labels.weekStart)).not.toBeInTheDocument();
    expect(screen.getByRole("dialog")).not.toHaveAccessibleDescription();
    const create = screen.getByRole("button", { name: labels.create });
    fireEvent.change(name, { target: { value: "   " } });
    fireEvent.click(create);
    expect(name).toBeInvalid();
    expect(save).not.toHaveBeenCalled();
    const fullName = "A".repeat(200);
    fireEvent.change(name, { target: { value: fullName } });
    fireEvent.click(create);
    expect(save).toHaveBeenCalledExactlyOnceWith({
      type: "createProject",
      name: fullName,
      teamId: undefined,
    });
  });

  it("blocks dismissal and duplicate submission until saving ends", () => {
    const { close, save, update } = show({ type: "edit", item: project }, { busy: true });
    const dismiss = screen.getByRole("button", { name: "Close" });
    fireEvent.click(dismiss);
    const saving = screen.getByRole("button", { name: labels.saving });
    expect(saving).toBeDisabled();
    fireEvent.click(saving);
    expect(close).not.toHaveBeenCalled();
    expect(save).not.toHaveBeenCalled();
    update({ busy: false });
    expect(screen.getByRole("button", { name: messages.common.save })).toBeEnabled();
    fireEvent.click(dismiss);
    expect(close).toHaveBeenCalledOnce();
  });

  it("prevents deletion when the consequences fail to load", () => {
    preview.mockReturnValue({ isError: true });
    const { save } = show({ type: "trash", item: direction });
    expect(screen.getByRole("alert")).toHaveTextContent(trash.previewError);
    expect(screen.queryByRole("radio")).not.toBeInTheDocument();
    const submit = screen.getByRole("button", { name: labels.trashAction });
    expect(submit).toBeDisabled();
    fireEvent.click(submit);
    expect(save).not.toHaveBeenCalled();
  });

  it("offers the default and both teams only when creating with multiple teams", () => {
    const { update, save } = show({ type: "createProject" });
    expect(screen.queryByRole("combobox")).not.toBeInTheDocument();
    update({ teams });
    const team = screen.getByRole("combobox", { name: labels.team });
    expect(
      within(team)
        .getAllByRole("option")
        .map((option) => option.textContent),
    ).toEqual([labels.defaultTeam, "Home", "Work"]);
    expect(team).toHaveValue("");
    fireEvent.change(screen.getByLabelText(labels.projectName), {
      target: { value: "  Kitchen  " },
    });
    fireEvent.change(team, { target: { value: "work" } });
    fireEvent.click(screen.getByRole("button", { name: labels.create }));
    expect(save).toHaveBeenCalledExactlyOnceWith({
      type: "createProject",
      name: "Kitchen",
      teamId: "work",
    });
  });

  it("clears the project icon while retaining its color and team", () => {
    const { save } = show({ type: "edit", item: project }, { teams });
    expect(screen.getByRole("dialog")).toHaveAccessibleDescription(project.name);
    const name = screen.getByLabelText(labels.projectName);
    expect(name).toHaveValue("Garden");
    expect(name).toHaveAttribute("maxlength", "200");
    expect(screen.queryByLabelText(labels.team)).not.toBeInTheDocument();
    expect(screen.getByLabelText(labels.color)).toHaveValue("3");
    const icon = screen.getByLabelText(labels.icon);
    expect(icon).toHaveValue("book");
    expect(
      within(icon)
        .getAllByRole("option")
        .map((option) => option.textContent),
    ).toEqual(["Folder", "Home", "Briefcase", "Heart", "Book", "Sparkles"]);
    fireEvent.change(icon, { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: messages.common.save }));
    expect(save).toHaveBeenCalledExactlyOnceWith({
      type: "edit",
      kind: "project",
      id: "first",
      revision: 8,
      patch: { name: "Garden", color_index: 3, icon: null },
    });
  });

  it("renames and recolors a direction without project or hierarchy fields", () => {
    const { save } = show({ type: "edit", item: direction }, { teams });
    const name = screen.getByLabelText(labels.directionName);
    expect(name).toHaveValue("Existing direction");
    expect(name).not.toHaveAttribute("maxlength");
    const color = screen.getByLabelText(labels.color);
    expect(screen.getAllByRole("combobox")).toEqual([color]);
    expect(color).toHaveValue("2");
    fireEvent.change(name, { target: { value: "  Beds  " } });
    fireEvent.change(color, { target: { value: "4" } });
    fireEvent.click(screen.getByRole("button", { name: messages.common.save }));
    expect(save).toHaveBeenCalledExactlyOnceWith({
      type: "edit",
      kind: "direction",
      id: "direction",
      revision: 3,
      patch: { name: "Beds", color_index: 4 },
    });
  });

  it("lists only parents in the requested project when creating a direction", () => {
    const { save } = show({ type: "createDirection", projectId: "other" });
    expect(screen.getByRole("dialog")).not.toHaveAccessibleDescription();
    const parent = screen.getByLabelText(labels.parentDirection);
    expect(
      within(parent)
        .getAllByRole("option")
        .map((option) => option.textContent),
    ).toEqual([labels.noParent, "Other parent"]);
    expect(parent).toHaveValue("");
    fireEvent.change(screen.getByLabelText(labels.directionName), { target: { value: "Beds" } });
    fireEvent.click(screen.getByRole("button", { name: labels.create }));
    expect(save).toHaveBeenCalledExactlyOnceWith({
      type: "createDirection",
      projectId: "other",
      name: "Beds",
      parentId: undefined,
    });
  });

  it("keeps a new goal in its own project even when move destinations omit it", () => {
    const { save } = show({ type: "createGoal", projectId: "old", weekStart: "2024-01-01" });
    fireEvent.change(screen.getByLabelText(labels.goalTitle), { target: { value: "Repair" } });
    expect(screen.queryByLabelText(labels.targetProject)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: labels.create }));
    expect(save).toHaveBeenCalledExactlyOnceWith({
      type: "createGoal",
      projectId: "old",
      title: "Repair",
      weekStart: "2024-01-01",
    });
  });

  it("drops a stale parent from another project even without changing the destination", () => {
    const { save } = show({
      type: "move",
      item: { ...direction, projectId: "first", parentId: "other-parent" },
    });
    fireEvent.click(screen.getByRole("button", { name: labels.move }));
    expect(save).toHaveBeenCalledExactlyOnceWith({
      type: "moveDirection",
      id: "direction",
      revision: 3,
      projectId: "first",
      parentId: undefined,
    });
  });

  it("rejects Sunday and accepts the following Monday across New Year", () => {
    const { save } = show({ type: "createGoal", projectId: "other", weekStart: "2023-12-25" });
    const week = screen.getByLabelText(labels.weekStart);
    expect(week).toHaveValue("2023-12-25");
    expect(screen.queryByRole("combobox")).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(labels.goalTitle), { target: { value: "  Plant  " } });
    const submit = screen.getByRole("button", { name: labels.create });
    fireEvent.change(week, { target: { value: "2023-12-31" } });
    fireEvent.click(submit);
    expect(screen.getByRole("alert")).toHaveTextContent(labels.requireMonday);
    expect(save).not.toHaveBeenCalled();
    fireEvent.change(week, { target: { value: "2024-01-01" } });
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    fireEvent.click(submit);
    expect(save).toHaveBeenCalledExactlyOnceWith({
      type: "createGoal",
      projectId: "other",
      title: "Plant",
      weekStart: "2024-01-01",
    });
  });

  it("counts nested items once and preserves the choice to detach project tasks while saving", () => {
    preview.mockReturnValue({ data: { directions: 2, tasks: 5, openTasks: 3, goals: 4 } });
    const { save, close, update } = show({ type: "trash", item: project });
    expect(screen.getByRole("dialog")).toHaveAccessibleDescription(
      "Move “Garden” and 11 nested items to the trash?",
    );
    expect(screen.getByRole("group")).toHaveAccessibleName(
      "2 directions · 5 tasks (3 open) · 4 weekly goals",
    );
    const keep = screen.getByRole("radio", { name: trash.keepTasks });
    fireEvent.click(keep);
    expect(screen.getByText(trash.keepProjectTasks)).toBeVisible();
    update({ busy: true });
    expect(keep).toBeDisabled();
    expect(screen.getByRole("radio", { name: trash.trashTogether })).toBeDisabled();
    expect(screen.getByRole("button", { name: messages.common.cancel })).toBeDisabled();
    expect(screen.getByRole("button", { name: labels.saving })).toBeDisabled();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(close).not.toHaveBeenCalled();
    update();
    expect(keep).toBeChecked();
    fireEvent.click(screen.getByRole("button", { name: labels.trashAction }));
    expect(save).toHaveBeenCalledExactlyOnceWith({
      type: "trash",
      kind: "project",
      id: "first",
      revision: 8,
      keepTasks: true,
    });
  });
});
