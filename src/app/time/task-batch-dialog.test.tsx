import React from "react";
import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { describe, expect, it, vi } from "vitest";
import type { TaskBatchAction } from "@/hooks/use-time-task-batch";
import messages from "@/messages/en.json";
import { TaskBatchDialog, type TaskBatchChoice, type TaskBatchOptions } from "./task-batch-dialog";

const targets = [
  { task_id: "one", revision: 3, title: "Prune trees" },
  { task_id: "two", revision: 5, title: "Water beds" },
];
const options: TaskBatchOptions = {
  states: [
    { id: "backlog", name: "Backlog", type: "unstarted" },
    { id: "active", name: "Under way", type: "started" },
    { id: "done", name: "Done", type: "completed" },
    { id: "dropped", name: "Dropped", type: "canceled" },
  ],
  labels: [{ id: "outside", name: "Outdoors" }],
  people: [{ id: "ana", name: "Ana" }],
  teams: [{ id: "garden", name: "Garden team" }],
  projects: [
    { id: "orchard", name: "Orchard" },
    { id: "beds", name: "Raised beds" },
  ],
  directions: [
    { id: "apple", name: "Apple trees", projectId: "orchard" },
    { id: "flowers", name: "Flowers", projectId: "beds" },
  ],
  canArchive: true,
};

type Props = React.ComponentProps<typeof TaskBatchDialog>;

function open(overrides: Partial<Props> = {}) {
  const close = vi.fn();
  const apply = vi.fn();
  const user = userEvent.setup();
  const props: Props = {
    intent: { targets },
    options,
    busy: false,
    offline: false,
    close,
    apply,
    ...overrides,
  };
  const view = (updates: Partial<Props> = {}) => (
    <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
      <TaskBatchDialog {...props} {...updates} />
    </NextIntlClientProvider>
  );
  const { rerender } = render(view());
  return {
    close,
    apply,
    user,
    dialog: within(screen.getByRole("dialog")),
    refresh: (updates: Partial<Props>) => rerender(view(updates)),
  };
}

describe("Bulk task editing", () => {
  it.each([
    ["reopen", { type: "reopen" }],
    ["complete", { type: "complete" }],
    ["cancel", { type: "cancel" }],
    ["unplanned", { type: "unplanned", is_unplanned: true }],
    ["planned", { type: "unplanned", is_unplanned: false }],
    ["archive", { type: "archive" }],
  ] satisfies [TaskBatchChoice, TaskBatchAction][])(
    "dispatches %s for the selected tasks only after Apply",
    async (choice, expected) => {
      const { user, dialog, apply } = open();
      const submit = dialog.getByRole("button", { name: "Apply" });
      expect(dialog.getByText("2 tasks selected")).toBeVisible();
      expect(submit).toBeDisabled();
      await user.selectOptions(dialog.getByRole("combobox", { name: "Action" }), choice);
      expect(submit).toBeEnabled();
      expect(apply).not.toHaveBeenCalled();
      await user.click(submit);
      expect(apply).toHaveBeenLastCalledWith(expected);
    },
  );

  it.each([
    ["priority", "Priority", "0", { type: "priority", priority: 0 }],
    ["addLabel", "Label", "outside", { type: "label", label_id: "outside", assigned: true }],
    ["removeLabel", "Label", "outside", { type: "label", label_id: "outside", assigned: false }],
    ["assignee", "Assignee", "ana", { type: "assignee", assignee_member_id: "ana" }],
    ["assignee", "Assignee", "none", { type: "assignee", assignee_member_id: null }],
    ["direction", "Direction", "apple", { type: "move", direction_id: "apple" }],
    ["direction", "Direction", "none", { type: "move", direction_id: null }],
    ["team", "Team", "garden", { type: "move", team_id: "garden" }],
  ] satisfies [TaskBatchChoice, string, string, TaskBatchAction][])(
    "requires a value for %s and submits %s as the selected value",
    async (choice, label, value, expected) => {
      const { user, dialog, apply } = open();
      const submit = dialog.getByRole("button", { name: "Apply" });
      await user.selectOptions(dialog.getByRole("combobox", { name: "Action" }), choice);
      const field = dialog.getByRole("combobox", { name: label });
      expect(field).toHaveValue("");
      expect(submit).toBeDisabled();
      await user.selectOptions(field, value);
      await user.click(submit);
      expect(apply).toHaveBeenLastCalledWith(expected);
    },
  );

  it("uses a blank estimate to clear the estimate, and retains an explicit zero", async () => {
    const { user, dialog, apply } = open({ intent: { targets, initial: "estimate" } });
    expect(screen.getByRole("dialog", { name: "Change estimate" })).toBeVisible();
    expect(dialog.queryByRole("combobox", { name: "Action" })).not.toBeInTheDocument();
    const estimate = dialog.getByRole("spinbutton", { name: /Estimate/i });
    const submit = dialog.getByRole("button", { name: "Apply" });
    expect(estimate).toHaveValue(null);
    await user.click(submit);
    expect(apply).toHaveBeenLastCalledWith({ type: "estimate", estimate: null });
    await user.type(estimate, "0");
    await user.click(submit);
    expect(apply).toHaveBeenLastCalledWith({ type: "estimate", estimate: 0 });
  });

  it("limits directions to the selected project and clears the direction after changing projects", async () => {
    const { user, dialog, apply } = open();
    await user.selectOptions(dialog.getByRole("combobox", { name: "Action" }), "project");
    const project = dialog.getByRole("combobox", { name: "Project" });
    const submit = dialog.getByRole("button", { name: "Apply" });
    expect(submit).toBeDisabled();
    expect(dialog.queryByRole("combobox", { name: "Direction" })).not.toBeInTheDocument();
    await user.selectOptions(project, "orchard");
    const direction = dialog.getByRole("combobox", { name: "Direction" });
    expect(within(direction).queryByRole("option", { name: "Flowers" })).not.toBeInTheDocument();
    await user.selectOptions(direction, "apple");
    await user.click(submit);
    expect(apply).toHaveBeenLastCalledWith({
      type: "move",
      project_id: "orchard",
      direction_id: "apple",
    });
    await user.selectOptions(project, "beds");
    expect(direction).toHaveDisplayValue("No direction");
    expect(
      within(direction).queryByRole("option", { name: "Apple trees" }),
    ).not.toBeInTheDocument();
    await user.click(submit);
    expect(apply).toHaveBeenLastCalledWith({
      type: "move",
      project_id: "beds",
      direction_id: null,
    });
    await user.selectOptions(project, "none");
    expect(dialog.queryByRole("combobox", { name: "Direction" })).not.toBeInTheDocument();
    await user.click(submit);
    expect(apply).toHaveBeenLastCalledWith({ type: "move", project_id: null, direction_id: null });
  });

  it("asks again how to handle subtasks after switching closing states and shows blockers only when relevant", async () => {
    const { user, dialog, apply } = open({
      options: { ...options, needsCloseMode: true, blockers: ["Wait for delivery", "Order tools"] },
    });
    const submit = dialog.getByRole("button", { name: "Apply" });
    const pick = dialog.getByRole("combobox", { name: "Action" });
    await user.selectOptions(pick, "state");
    const state = dialog.getByRole("combobox", { name: "Status" });
    await user.selectOptions(state, "backlog");
    expect(dialog.queryByText("Wait for delivery")).not.toBeInTheDocument();
    await user.selectOptions(state, "active");
    expect(dialog.getAllByRole("listitem").map((item) => item.textContent)).toEqual([
      "Wait for delivery",
      "Order tools",
    ]);
    expect(dialog.queryByRole("combobox", { name: "Subtasks" })).not.toBeInTheDocument();
    await user.click(submit);
    expect(apply).toHaveBeenLastCalledWith({ type: "state", state_id: "active" });
    await user.selectOptions(state, "done");
    const subtasks = dialog.getByRole("combobox", { name: "Subtasks" });
    expect(submit).toBeDisabled();
    await user.selectOptions(subtasks, "all");
    await user.click(submit);
    expect(apply).toHaveBeenLastCalledWith({ type: "state", state_id: "done", mode: "all" });
    await user.selectOptions(state, "dropped");
    expect(subtasks).toHaveValue("");
    expect(submit).toBeDisabled();
    expect(dialog.queryByText("Wait for delivery")).not.toBeInTheDocument();
    await user.selectOptions(subtasks, "parent");
    await user.click(submit);
    expect(apply).toHaveBeenLastCalledWith({ type: "state", state_id: "dropped", mode: "parent" });
    await user.selectOptions(pick, "complete");
    expect(submit).toBeDisabled();
    expect(dialog.getByText("Wait for delivery")).toBeVisible();
    await user.selectOptions(dialog.getByRole("combobox", { name: "Subtasks" }), "all");
    await user.click(submit);
    expect(apply).toHaveBeenLastCalledWith({ type: "complete", mode: "all" });
  });

  it("offers only unarchive and trash on an archived selection, with a choice to keep subtasks", async () => {
    const { user, dialog, apply } = open({
      options: { ...options, allArchived: true, hasSubtasks: true },
    });
    const action = dialog.getByRole("combobox", { name: "Action" });
    expect(
      within(action)
        .getAllByRole("option")
        .map((item) => item.textContent),
    ).toEqual(["Choose an action", "Restore from archive", "Move to Trash"]);
    await user.selectOptions(action, "unarchive");
    await user.click(dialog.getByRole("button", { name: "Apply" }));
    expect(apply).toHaveBeenLastCalledWith({ type: "unarchive" });
    await user.selectOptions(action, "trash");
    expect(
      dialog.getByText("The selected tasks will be moved to Trash. You can restore them later."),
    ).toBeVisible();
    const submit = dialog.getByRole("button", { name: "Move to Trash" });
    const children = dialog.getByRole("combobox", { name: "Subtasks" });
    expect(children).toHaveDisplayValue("Move subtasks to Trash with their parent");
    await user.click(submit);
    expect(apply).toHaveBeenLastCalledWith({ type: "trash", keep_children: false });
    await user.selectOptions(children, "keep");
    await user.click(submit);
    expect(apply).toHaveBeenLastCalledWith({ type: "trash", keep_children: true });
    await user.selectOptions(children, "trash");
    await user.click(submit);
    expect(apply).toHaveBeenLastCalledWith({ type: "trash", keep_children: false });
  });

  it("hides unavailable actions and sends a fixed restoration for a trashed task", async () => {
    const { dialog, user, apply, refresh } = open({
      options: { ...options, canArchive: false, labels: [] },
    });
    for (const name of ["Archive", "Add label", "Remove label", "Restore from Trash"]) {
      expect(dialog.queryByRole("option", { name })).not.toBeInTheDocument();
    }
    refresh({ intent: { targets: [targets[0]], action: { type: "restore" } } });
    expect(dialog.getByText("Prune trees")).toBeVisible();
    expect(dialog.queryByRole("combobox", { name: "Action" })).not.toBeInTheDocument();
    await user.click(dialog.getByRole("button", { name: "Apply" }));
    expect(apply).toHaveBeenLastCalledWith({ type: "restore" });
  });

  it("preserves the fixed drag destination and blocks submission or dismissal while busy", async () => {
    const action = { type: "move", project_id: "orchard", direction_id: "apple" } as const;
    const { user, dialog, apply, close, refresh } = open({
      intent: { targets: [targets[0]], action, destination: "Apple trees" },
      busy: true,
    });
    expect(screen.getByRole("dialog", { name: "Move to Apple trees" })).toBeVisible();
    expect(dialog.getByText(/Changing projects clears milestones/)).toBeVisible();
    const submit = dialog.getByRole("button", { name: "Apply" });
    const cancel = dialog.getByRole("button", { name: "Cancel" });
    expect(submit).toBeDisabled();
    expect(cancel).toBeDisabled();
    fireEvent.submit(submit.closest("form")!);
    await user.keyboard("{Escape}");
    expect(apply).not.toHaveBeenCalled();
    expect(close).not.toHaveBeenCalled();

    refresh({ busy: false, offline: true });
    expect(submit).toBeDisabled();
    expect(cancel).toBeEnabled();
    fireEvent.submit(submit.closest("form")!);
    expect(apply).not.toHaveBeenCalled();
    refresh({ busy: false, offline: false });
    await user.click(submit);
    expect(apply).toHaveBeenLastCalledWith(action);
    await user.keyboard("{Escape}");
    expect(close).toHaveBeenCalledOnce();
  });

  it.each([
    ["limit", "Select up to 100 tasks at a time."],
    ["stale", "This task changed. Refresh your selection and try again."],
    ["failed", "The batch could not be saved."],
  ])("shows %s feedback and leaves the user able to cancel", async (error, message) => {
    const { user, dialog, close } = open({ error });
    expect(dialog.getByRole("alert")).toHaveTextContent(message);
    await user.click(dialog.getByRole("button", { name: "Cancel" }));
    expect(close).toHaveBeenCalledOnce();
  });

  it.each(["archive", "direction", "team", "cancel", "restore"] as const)(
    "shows the specific caution for %s",
    (choice) => {
      const { dialog } = open({ intent: { targets, initial: choice } });
      expect(dialog.getByText(messages.time.batch.caution[choice])).toBeVisible();
      for (const [other, warning] of Object.entries(messages.time.batch.caution)) {
        if (other !== choice) expect(dialog.queryByText(warning)).not.toBeInTheDocument();
      }
    },
  );

  it("requires a family choice when canceling and does not display a blocker warning", () => {
    const { dialog, apply } = open({
      intent: { targets, initial: "cancel" },
      options: { ...options, needsCloseMode: true, blockers: ["Still waiting"] },
    });
    const submit = dialog.getByRole("button", { name: "Apply" });
    const family = dialog.getByRole("combobox", { name: "Subtasks" });

    expect(dialog.queryByText("Still waiting")).not.toBeInTheDocument();
    expect(submit).toBeDisabled();
    fireEvent.submit(submit.closest("form")!);
    expect(apply).not.toHaveBeenCalled();

    fireEvent.change(family, { target: { value: "all" } });
    expect(submit).toBeEnabled();
    fireEvent.click(submit);
    expect(apply).toHaveBeenCalledExactlyOnceWith({ type: "cancel", mode: "all" });
  });

  it("hides restore actions in an active selection and keeps ordinary Apply non-destructive", () => {
    const { dialog, apply } = open();
    const choose = dialog.getByRole("combobox", { name: "Action" });
    expect(within(choose).queryByRole("option", { name: "Restore from archive" })).toBeNull();
    expect(within(choose).queryByRole("option", { name: "Restore from Trash" })).toBeNull();
    fireEvent.submit(choose.closest("form")!);
    expect(apply).not.toHaveBeenCalled();

    fireEvent.change(choose, { target: { value: "complete" } });
    expect(dialog.getByRole("button", { name: "Apply" })).not.toHaveClass("bg-destructive");
    fireEvent.change(choose, { target: { value: "trash" } });
    expect(dialog.getByRole("button", { name: "Move to Trash" })).toHaveClass("bg-destructive");
    expect(dialog.queryByRole("combobox", { name: "Subtasks" })).not.toBeInTheDocument();
  });

  it("keeps workflow warnings separate from project and direction choices with the same IDs", () => {
    const special = {
      ...options,
      needsCloseMode: true,
      blockers: ["Wait for delivery"],
      states: [
        ...options.states,
        { id: "orchard", name: "Harvested", type: "completed" },
        { id: "apple", name: "Growing", type: "started" },
      ],
    };
    const { dialog, apply, refresh } = open({ options: special });
    const action = dialog.getByRole("combobox", { name: "Action" });
    expect(dialog.queryByRole("spinbutton")).not.toBeInTheDocument();
    expect(dialog.queryByRole("note")).not.toBeInTheDocument();

    fireEvent.change(action, { target: { value: "project" } });
    fireEvent.change(dialog.getByRole("combobox", { name: "Project" }), {
      target: { value: "orchard" },
    });
    expect(dialog.getByRole("combobox", { name: "Direction" })).toBeVisible();
    expect(dialog.queryByRole("combobox", { name: "Subtasks" })).not.toBeInTheDocument();
    expect(dialog.queryByText("Wait for delivery")).not.toBeInTheDocument();
    expect(dialog.getByRole("note")).toHaveTextContent(messages.time.batch.caution.project);

    fireEvent.change(action, { target: { value: "direction" } });
    fireEvent.change(dialog.getByRole("combobox", { name: "Direction" }), {
      target: { value: "apple" },
    });
    expect(dialog.getAllByRole("combobox", { name: "Direction" })).toHaveLength(1);
    expect(dialog.queryByText("Wait for delivery")).not.toBeInTheDocument();
    expect(dialog.getByRole("note")).toHaveTextContent(messages.time.batch.caution.direction);
    fireEvent.click(dialog.getByRole("button", { name: "Apply" }));
    expect(apply).toHaveBeenCalledExactlyOnceWith({ type: "move", direction_id: "apple" });

    fireEvent.change(action, { target: { value: "state" } });
    fireEvent.change(dialog.getByRole("combobox", { name: "Status" }), {
      target: { value: "orchard" },
    });
    expect(dialog.queryByRole("note")).not.toBeInTheDocument();
    expect(dialog.getByRole("combobox", { name: "Subtasks" })).toBeVisible();
    expect(dialog.getByText("Wait for delivery")).toBeVisible();
    refresh({ options: { ...special, blockers: undefined } });
    expect(dialog.queryByRole("list")).not.toBeInTheDocument();
  });
});
