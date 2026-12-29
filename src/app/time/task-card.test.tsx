import React from "react";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { TimeTask, TimeTaskDetail } from "@/hooks/use-time-tasks";
import messages from "@/messages/en.json";
import { TaskCard } from "./task-dialog";
import type { TaskDescriptionDraft } from "./task-description";

const task: TimeTask = {
  id: "task-1",
  team_id: "team-1",
  number: 1,
  title: "Plan garden",
  state_id: "todo",
  project_id: "orchard",
  direction_id: "garden",
  parent_task_id: null,
  assignee_member_id: "member-1",
  creator_member_id: "member-1",
  delegate_member_id: "agent-1",
  priority: 2,
  estimate: 3,
  due_date: null,
  revision: 1,
  sort_order: 0,
  archived_at: null,
  completed_at: null,
  canceled_at: null,
  created_at: "2027-01-01T00:00:00Z",
  updated_at: "2027-01-01T00:00:00Z",
};

const detail: TimeTaskDetail = {
  id: task.id,
  title: task.title,
  description: "Initial notes",
  revision: task.revision,
  state_id: task.state_id,
  priority: task.priority,
  estimate: task.estimate,
  due_date: task.due_date,
  assignee_member_id: task.assignee_member_id,
};

const people = [{ id: "member-1", name: "Ana" }];
const delegates = [{ id: "agent-1", name: "Trellis" }];
const placement = {
  teams: [
    { id: "team-1", name: "Home" },
    { id: "team-2", name: "Office" },
  ],
  projects: [
    { id: "orchard", name: "Orchard" },
    { id: "kitchen", name: "Kitchen" },
  ],
  directions: [
    { id: "garden", name: "Garden", projectId: "orchard" },
    { id: "pantry", name: "Pantry", projectId: "kitchen" },
  ],
  delegates,
  teamMembers: [
    { teamId: "team-1", people, delegates, estimateUnit: "points_linear" },
    {
      teamId: "team-2",
      people: [],
      delegates: [{ id: "agent-2", name: "Shelf" }],
      estimateUnit: "minutes",
    },
  ],
};

function card(overrides: Partial<React.ComponentProps<typeof TaskCard>> = {}) {
  return (
    <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
      <TaskCard
        task={task}
        detail={detail}
        identifier="HOME-1"
        team="Home"
        project="Orchard"
        direction="Garden"
        unit="points_linear"
        states={[
          {
            id: "todo",
            team_id: "team-1",
            name: "Todo",
            type: "unstarted",
            color: "slate",
            position: 0,
            is_type_default: true,
          },
        ]}
        people={people}
        subtasks={[]}
        placement={placement}
        canWrite
        busy={false}
        offline={false}
        error={null}
        close={vi.fn()}
        selectTask={vi.fn()}
        save={vi.fn().mockResolvedValue(true)}
        resetError={vi.fn()}
        {...overrides}
      />
    </NextIntlClientProvider>
  );
}

function editor() {
  const dialog = within(screen.getByRole("dialog"));
  fireEvent.click(dialog.getByRole("button", { name: "Edit" }));
  return dialog;
}

afterEach(() => {
  vi.useRealTimers();
});

describe("Time task card", () => {
  it("renders Markdown formatting and links while dropping unsafe content", () => {
    render(
      card({
        detail: {
          ...detail,
          description: [
            "# Materials",
            "",
            "**Soil** and *seeds*, ~~old plan~~",
            "",
            "- Vegetables",
            "  - Carrots",
            "",
            "[Guide](https://example.com/guide)",
            "",
            "[Blocked](javascript:alert%281%29) ![Remote](https://example.com/track.png)",
            "",
            '<a href="https://example.com/raw">Raw HTML link</a>',
          ].join("\n"),
        },
      }),
    );
    const dialog = within(screen.getByRole("dialog"));
    expect(dialog.getByRole("heading", { name: "Materials" })).toBeVisible();
    expect(dialog.getByText("Soil").tagName).toBe("STRONG");
    expect(dialog.getByText("seeds").tagName).toBe("EM");
    expect(dialog.getByText("old plan").tagName).toBe("DEL");
    expect(within(dialog.getAllByRole("list")[0]).getByRole("list")).toHaveTextContent("Carrots");
    expect(dialog.getByRole("link", { name: "Guide" })).toHaveAttribute(
      "href",
      "https://example.com/guide",
    );
    expect(dialog.getAllByRole("link")).toHaveLength(1);
    expect(dialog.queryByRole("img")).not.toBeInTheDocument();
  });

  it("serializes description updates and saves the other draft fields separately", async () => {
    vi.useFakeTimers();
    const first = Promise.withResolvers<boolean>();
    const save = vi.fn().mockResolvedValue(true).mockReturnValueOnce(first.promise);
    const view = render(card({ save }));
    const dialog = editor();
    const description = dialog.getByLabelText("Description");
    fireEvent.change(description, { target: { value: "First draft" } });
    await act(async () => vi.advanceTimersByTimeAsync(699));
    expect(save).not.toHaveBeenCalled();
    await act(async () => vi.advanceTimersByTimeAsync(1));
    expect(dialog.getByText("Saving description…")).toBeVisible();
    expect(save).toHaveBeenLastCalledWith({
      type: "update",
      id: task.id,
      revision: 1,
      patch: { description: "First draft" },
    });

    fireEvent.change(description, { target: { value: "Second draft" } });
    fireEvent.change(dialog.getByLabelText("Task title"), { target: { value: "Garden schedule" } });
    await act(async () => vi.advanceTimersByTimeAsync(700));
    expect(save).toHaveBeenCalledTimes(1);
    await act(async () => first.resolve(true));
    view.rerender(card({ save, detail: { ...detail, revision: 2, description: "First draft" } }));
    await act(async () => vi.advanceTimersByTimeAsync(700));
    expect(save).toHaveBeenLastCalledWith({
      type: "update",
      id: task.id,
      revision: 2,
      patch: { description: "Second draft" },
    });
    view.rerender(card({ save, detail: { ...detail, revision: 3, description: "Second draft" } }));
    expect(dialog.getByLabelText("Task title")).toHaveValue("Garden schedule");
    await act(async () => fireEvent.click(dialog.getByRole("button", { name: "Save" })));
    expect(save).toHaveBeenLastCalledWith({
      type: "update",
      id: task.id,
      revision: 3,
      patch: { title: "Garden schedule" },
    });
    expect(dialog.getByText("Second draft")).toBeVisible();
  });

  it("closes immediately, then restores a conflicted draft beside the server description", async () => {
    vi.useFakeTimers();
    const pending = Promise.withResolvers<boolean>();
    const descriptionDrafts = new Map<string, TaskDescriptionDraft>();
    const save = vi.fn().mockReturnValueOnce(pending.promise).mockResolvedValue(true);
    const close = vi.fn();
    const view = render(card({ save, close, descriptionDrafts }));
    const dialog = editor();
    fireEvent.change(dialog.getByLabelText("Description"), { target: { value: "Private draft" } });
    fireEvent.click(dialog.getByRole("button", { name: "Close" }));
    expect(close).toHaveBeenCalledOnce();
    expect(save).toHaveBeenCalledOnce();
    view.unmount();
    await act(async () => pending.resolve(false));

    render(
      card({
        save,
        descriptionDrafts,
        detail: { ...detail, revision: 2, description: "**Server notes**" },
      }),
    );
    const reopened = within(screen.getByRole("dialog"));
    fireEvent.click(reopened.getByRole("button", { name: "Resume editing" }));
    expect(reopened.getByRole("alert")).toHaveTextContent("Server notes");
    expect(reopened.getByLabelText("Description")).toHaveValue("Private draft");
    expect(reopened.getByRole("button", { name: "Save" })).toBeDisabled();
    fireEvent.click(
      reopened.getByRole("button", { name: "Keep my draft and use the latest version" }),
    );
    await act(async () => vi.advanceTimersByTimeAsync(700));
    expect(save).toHaveBeenCalledOnce();
    await act(async () => fireEvent.click(reopened.getByRole("button", { name: "Save" })));
    expect(save).toHaveBeenLastCalledWith({
      type: "update",
      id: task.id,
      revision: 2,
      patch: { description: "Private draft" },
    });
    expect(reopened.getByRole("button", { name: "Edit" })).toBeVisible();
  });

  it("uses Enter and Shift+Enter after a valid title save", async () => {
    const newSibling = vi.fn();
    const createSubtask = vi.fn();
    const save = vi.fn().mockResolvedValue(true);
    render(card({ newSibling, createSubtask, save }));
    const dialog = editor();
    const title = dialog.getByLabelText("Task title");
    fireEvent.change(title, { target: { value: "" } });
    fireEvent.keyDown(title, { key: "Enter" });
    expect(title).toBeInvalid();
    expect(newSibling).not.toHaveBeenCalled();
    fireEvent.change(title, { target: { value: "Garden calendar" } });
    fireEvent.keyDown(title, { key: "Enter", repeat: true });
    expect(save).not.toHaveBeenCalled();
    await act(async () => fireEvent.keyDown(title, { key: "Enter", shiftKey: true }));
    expect(createSubtask).toHaveBeenCalledOnce();
    expect(dialog.getByRole("button", { name: "Edit" })).toBeVisible();
    fireEvent.click(dialog.getByRole("button", { name: "Edit" }));
    await act(async () => fireEvent.keyDown(dialog.getByLabelText("Task title"), { key: "Enter" }));
    expect(newSibling).toHaveBeenCalledOnce();
    expect(dialog.queryByLabelText("Task title")).not.toBeInTheDocument();
  });

  it("updates placement and eligible delegates across teams", async () => {
    const save = vi.fn().mockResolvedValue(true);
    render(card({ save }));
    const dialog = editor();
    fireEvent.change(dialog.getByLabelText("Team"), { target: { value: "team-2" } });
    expect(dialog.getByLabelText("Assignee")).toHaveValue("");
    expect(dialog.getByLabelText("Estimate")).toHaveValue(null);
    expect(dialog.queryByRole("option", { name: "Trellis" })).not.toBeInTheDocument();
    expect(dialog.getByLabelText("Project")).toHaveValue("orchard");
    fireEvent.change(dialog.getByLabelText("Agent delegate"), { target: { value: "agent-2" } });
    fireEvent.change(dialog.getByLabelText("Project"), { target: { value: "kitchen" } });
    expect(dialog.getByLabelText("Direction")).toHaveValue("");
    fireEvent.change(dialog.getByLabelText("Direction"), { target: { value: "pantry" } });
    await act(async () => fireEvent.click(dialog.getByRole("button", { name: "Save" })));
    expect(save).toHaveBeenLastCalledWith({
      type: "update",
      id: task.id,
      revision: 1,
      patch: {
        team_id: "team-2",
        project_id: "kitchen",
        direction_id: "pantry",
        assignee_member_id: null,
        delegate_member_id: "agent-2",
        estimate: null,
      },
    });
    expect(dialog.getByRole("button", { name: "Edit" })).toBeVisible();
  });

  it("counts completed and canceled subtasks and keeps inherited placement read-only", () => {
    const child = { ...task, id: "child", parent_task_id: task.id };
    const view = render(
      card({
        subtasks: [
          { task: { ...child, completed_at: "2027-01-03T00:00:00Z" }, identifier: "HOME-2" },
          {
            task: { ...child, id: "child-2", canceled_at: "2027-01-04T00:00:00Z" },
            identifier: "HOME-3",
          },
          { task: { ...child, id: "child-3" }, identifier: "HOME-4" },
        ],
      }),
    );
    expect(screen.getByText("2/3 closed")).toBeVisible();
    view.rerender(card({ task: child }));
    const dialog = editor();
    expect(dialog.queryByLabelText("Team")).not.toBeInTheDocument();
    expect(dialog.queryByLabelText("Project")).not.toBeInTheDocument();
    expect(dialog.queryByLabelText("Direction")).not.toBeInTheDocument();
    expect(dialog.getByLabelText("Agent delegate")).toBeEnabled();
  });
});
