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

  it("retains a valid existing parent and disables moving with no destinations", () => {
    const open = show({
      type: "move",
      item: { ...direction, projectId: "other", parentId: "other-parent" },
    });

    expect(screen.getByRole("combobox", { name: labels.targetProject })).toHaveValue("other");
    expect(screen.getByRole("combobox", { name: labels.parentDirection })).toHaveValue(
      "other-parent",
    );
    open.update({ projects: [] });
    expect(screen.getByRole("button", { name: labels.move })).toBeDisabled();
  });

  it("clears the non-Monday error after a correction and keeps the editor after a failed save", async () => {
    const { save, close } = show({ type: "edit", item: goal });
    save.mockResolvedValueOnce(false);
    const week = screen.getByLabelText(labels.weekStart);
    const saveButton = screen.getByRole("button", { name: messages.common.save });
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
