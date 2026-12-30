import React, { type ComponentProps, type ReactNode } from "react";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { describe, expect, it, vi } from "vitest";
import type { TimeTask, TimeTaskAction, TimeTaskDetail } from "@/hooks/use-time-tasks";
import messages from "@/messages/en.json";
import { TaskCard, TaskCreateDialog } from "./task-dialog";

const teams = [
  { id: "team-1", name: "Home" },
  { id: "team-2", name: "Work" },
];
const projects = [
  { id: "project-1", name: "Orchard" },
  { id: "project-2", name: "Studio" },
];
const directions = [
  { id: "direction-1", name: "Garden", projectId: "project-1" },
  { id: "direction-2", name: "Design", projectId: "project-2" },
  { id: "direction-3", name: "Research", projectId: "project-2" },
];
const labels = messages.time.task;

function localized(child: ReactNode) {
  return (
    <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
      {child}
    </NextIntlClientProvider>
  );
}

function createDialog(overrides: Partial<ComponentProps<typeof TaskCreateDialog>> = {}) {
  const save = vi.fn(async (_action: TimeTaskAction) => true);
  const close = vi.fn();
  const props: ComponentProps<typeof TaskCreateDialog> = {
    initial: {},
    teams,
    projects,
    directions,
    busy: false,
    offline: false,
    error: null,
    save,
    close,
    ...overrides,
  };
  render(localized(<TaskCreateDialog {...props} />));
  return { save, close };
}

function submitForm(title = "Plan a release") {
  const input = screen.getByRole("textbox", { name: labels.title }) as HTMLInputElement;
  fireEvent.change(input, { target: { value: title } });
  if (!input.form) throw new Error("Task dialog needs a form");
  fireEvent.submit(input.form);
}

const task: TimeTask = {
  id: "task-1",
  team_id: "team-1",
  number: 1,
  title: "Plan garden",
  state_id: "todo",
  project_id: "project-1",
  direction_id: "direction-1",
  parent_task_id: null,
  assignee_member_id: "home-person",
  creator_member_id: "member",
  delegate_member_id: "home-agent",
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

describe("create a Time task", () => {
  it("uses the chosen placement and trims the title when creating a task", () => {
    const { save } = createDialog({
      initial: { teamId: "team-1", projectId: "project-1", directionId: "direction-1" },
    });
    const team = screen.getByRole("combobox", { name: labels.team });
    const project = screen.getByRole("combobox", { name: labels.project });
    const direction = screen.getByRole("combobox", { name: labels.direction });
    expect(direction).toHaveValue("direction-1");

    fireEvent.change(team, { target: { value: "team-2" } });
    fireEvent.change(project, { target: { value: "project-2" } });
    expect(direction).toHaveValue("");
    expect(within(direction).queryByRole("option", { name: "Garden" })).not.toBeInTheDocument();
    fireEvent.change(direction, { target: { value: "direction-2" } });
    submitForm("  Plan a release  ");

    expect(save).toHaveBeenCalledExactlyOnceWith({
      type: "create",
      title: "Plan a release",
      teamId: "team-2",
      requestId: expect.stringMatching(/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i),
      fields: { project_id: "project-2", direction_id: "direction-2" },
    });
  });

  it("reuses the request ID after a failed save and closes only on success", async () => {
    const { save, close } = createDialog();
    save.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    submitForm();
    expect(close).not.toHaveBeenCalled();

    submitForm();

    expect(save).toHaveBeenCalledTimes(2);
    expect(save.mock.calls[1]).toEqual(save.mock.calls[0]);
    await waitFor(() => expect(close).toHaveBeenCalledTimes(1));
  });

  it("creates an unplaced task in the first eligible team by default", () => {
    const { save } = createDialog();
    expect(screen.getByRole("combobox", { name: labels.team })).toHaveValue("team-1");
    expect(screen.getByRole("combobox", { name: labels.project })).toHaveValue("");
    expect(screen.getByRole("combobox", { name: labels.direction })).toBeDisabled();

    fireEvent.change(screen.getByRole("textbox", { name: labels.title }), {
      target: { value: "New planting" },
    });
    fireEvent.click(screen.getByRole("button", { name: labels.create }));

    expect(save).toHaveBeenCalledExactlyOnceWith({
      type: "create",
      title: "New planting",
      teamId: "team-1",
      requestId: expect.any(String),
      fields: { project_id: null, direction_id: null },
    });
  });

  it.each([
    [{ projectId: "closed-project" }, labels.unavailableProject],
    [{ projectId: "project-1", directionId: "direction-2" }, labels.unavailableDirection],
    [{ projectId: "project-2", directionId: "removed-direction" }, labels.unavailableDirection],
  ] satisfies [ComponentProps<typeof TaskCreateDialog>["initial"], string][])(
    "blocks a stale placement %j before saving",
    (initial, message) => {
      const { save } = createDialog({ initial });
      expect(screen.getByRole("option", { name: message })).toBeDisabled();
      expect(screen.getByRole("button", { name: labels.create })).toBeDisabled();

      submitForm();

      expect(save).not.toHaveBeenCalled();
    },
  );

  it.each<[string, Partial<ComponentProps<typeof TaskCreateDialog>>]>([
    ["no eligible teams", { teams: [] }],
    ["an unavailable initial team", { initial: { teamId: "removed-team" } }],
    ["an active save", { busy: true }],
    ["offline operation", { offline: true }],
    ["a blank title", {}],
  ])("rejects a submit event with %s", (situation, props) => {
    const { save } = createDialog(props);
    if (props.busy) expect(screen.getByRole("combobox", { name: labels.team })).toBeDisabled();
    if (props.offline) expect(screen.getByRole("alert")).toHaveTextContent(labels.offline);
    submitForm(situation === "a blank title" ? "  " : "Ready task");

    expect(save).not.toHaveBeenCalled();
  });

  it("inherits a parent task's placement without requiring stale project or direction options", () => {
    const { save } = createDialog({
      initial: {
        parent: task,
        teamId: "team-1",
        projectId: "archived-project",
        directionId: "archived-direction",
      },
    });
    expect(screen.getByRole("dialog", { name: labels.newSubtask })).toBeVisible();
    expect(screen.getByRole("combobox", { name: labels.team })).toBeDisabled();
    expect(screen.queryByRole("combobox", { name: labels.project })).not.toBeInTheDocument();
    expect(screen.queryByRole("combobox", { name: labels.direction })).not.toBeInTheDocument();

    fireEvent.change(screen.getByRole("textbox", { name: labels.title }), {
      target: { value: "Prepare a bed" },
    });
    fireEvent.click(screen.getByRole("button", { name: labels.create }));

    expect(save).toHaveBeenCalledExactlyOnceWith({
      type: "create",
      title: "Prepare a bed",
      teamId: "team-1",
      requestId: expect.any(String),
      fields: { parent_task_id: task.id },
    });
  });
});

const detail: TimeTaskDetail = {
  id: task.id,
  title: task.title,
  description: null,
  revision: task.revision,
  state_id: task.state_id,
  priority: task.priority,
  estimate: task.estimate,
  due_date: task.due_date,
  assignee_member_id: task.assignee_member_id,
};
const homePeople = [{ id: "home-person", name: "Home teammate" }];
const homeDelegates = [{ id: "home-agent", name: "Home agent" }];
const workPeople = [{ id: "work-person", name: "Work teammate" }];
const workDelegates = [{ id: "work-agent", name: "Work agent" }];
const placement = {
  teams,
  projects,
  directions,
  delegates: homeDelegates,
  teamMembers: [
    {
      teamId: "team-1",
      people: homePeople,
      delegates: homeDelegates,
      estimateUnit: "points_linear",
    },
    { teamId: "team-2", people: workPeople, delegates: workDelegates, estimateUnit: "minutes" },
  ],
};

function taskCard(overrides: Partial<ComponentProps<typeof TaskCard>> = {}) {
  const save = vi.fn(async (_action: TimeTaskAction) => true);
  const props: ComponentProps<typeof TaskCard> = {
    task,
    detail,
    identifier: "HOME-1",
    team: "Home",
    project: "Orchard",
    direction: "Garden",
    unit: "points_linear",
    states: [],
    people: homePeople,
    subtasks: [],
    canWrite: true,
    busy: false,
    offline: false,
    error: null,
    close: vi.fn(),
    selectTask: vi.fn(),
    save,
    resetError: vi.fn(),
    placement,
    ...overrides,
  };
  const rendered = render(localized(<TaskCard {...props} />));
  return {
    save,
    update(next: Partial<ComponentProps<typeof TaskCard>>) {
      rendered.rerender(localized(<TaskCard {...props} {...next} />));
    },
  };
}

describe("Time task card placement", () => {
  const delegateLabel = messages.time.taskEditor.delegate;

  it("moves a task across teams using the destination choices", async () => {
    const { save } = taskCard();
    fireEvent.click(screen.getByRole("button", { name: labels.edit }));
    const team = screen.getByRole("combobox", { name: labels.team });
    const project = screen.getByRole("combobox", { name: labels.project });
    const direction = screen.getByRole("combobox", { name: labels.direction });
    const assignee = screen.getByRole("combobox", { name: labels.assignee });
    const delegate = screen.getByRole("combobox", { name: delegateLabel });
    expect(team).toHaveValue("team-1");
    expect(project).toHaveValue("project-1");
    expect(direction).toHaveValue("direction-1");
    expect(assignee).toHaveValue("home-person");
    expect(delegate).toHaveValue("home-agent");

    fireEvent.change(team, { target: { value: "team-2" } });
    expect(assignee).toHaveValue("");
    expect(delegate).toHaveValue("");
    expect(
      within(assignee).queryByRole("option", { name: "Home teammate" }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole("spinbutton", { name: labels.estimate })).toHaveValue(null);
    fireEvent.change(project, { target: { value: "project-2" } });
    expect(direction).toHaveValue("");
    expect(within(direction).queryByRole("option", { name: "Garden" })).not.toBeInTheDocument();
    fireEvent.change(direction, { target: { value: "direction-2" } });
    fireEvent.change(assignee, { target: { value: "work-person" } });
    fireEvent.change(delegate, { target: { value: "work-agent" } });
    fireEvent.click(screen.getByRole("button", { name: messages.common.save }));

    await waitFor(() =>
      expect(save).toHaveBeenCalledExactlyOnceWith({
        type: "update",
        id: task.id,
        revision: 1,
        patch: {
          team_id: "team-2",
          project_id: "project-2",
          direction_id: "direction-2",
          assignee_member_id: "work-person",
          delegate_member_id: "work-agent",
          estimate: null,
        },
      }),
    );
  });

  it("honors explicit clears from task details over the older list placement", () => {
    taskCard({
      detail: {
        ...detail,
        team_id: "team-2",
        project_id: null,
        direction_id: null,
        delegate_member_id: null,
      },
    });
    fireEvent.click(screen.getByRole("button", { name: labels.edit }));

    expect(screen.getByRole("combobox", { name: labels.team })).toHaveValue("team-2");
    expect(screen.getByRole("combobox", { name: labels.project })).toHaveValue("");
    const direction = screen.getByRole("combobox", { name: labels.direction });
    expect(direction).toHaveValue("");
    expect(direction).toBeDisabled();
    expect(screen.getByRole("combobox", { name: delegateLabel })).toHaveValue("");
  });

  it.each(["team", "project", "direction"] as const)(
    "holds a move when its destination %s becomes unavailable",
    (missing) => {
      const { save, update } = taskCard();
      fireEvent.click(screen.getByRole("button", { name: labels.edit }));
      fireEvent.change(screen.getByRole("combobox", { name: labels.team }), {
        target: { value: "team-2" },
      });
      fireEvent.change(screen.getByRole("combobox", { name: labels.project }), {
        target: { value: "project-2" },
      });
      fireEvent.change(screen.getByRole("combobox", { name: labels.direction }), {
        target: { value: "direction-2" },
      });
      const submit = screen.getByRole("button", { name: messages.common.save });
      expect(submit).toBeEnabled();

      update({
        placement: {
          ...placement,
          teams: missing === "team" ? [teams[0]] : teams,
          projects: missing === "project" ? [projects[0]] : projects,
          directions: missing === "direction" ? [directions[0], directions[2]] : directions,
        },
      });

      expect(submit).toBeDisabled();
      expect(save).not.toHaveBeenCalled();
    },
  );

  it("allows updating a title without moving a task from its unavailable placement", async () => {
    const { save } = taskCard({
      detail: { ...detail, project_id: "archived-project", direction_id: "archived-direction" },
    });
    fireEvent.click(screen.getByRole("button", { name: labels.edit }));
    expect(screen.getByRole("option", { name: labels.unavailableProject })).toBeDisabled();
    expect(screen.getByRole("option", { name: labels.unavailableDirection })).toBeDisabled();
    fireEvent.change(screen.getByRole("textbox", { name: labels.title }), {
      target: { value: "New title" },
    });
    const submit = screen.getByRole("button", { name: messages.common.save });

    expect(submit).toBeEnabled();
    fireEvent.click(submit);

    await waitFor(() =>
      expect(save).toHaveBeenCalledExactlyOnceWith({
        type: "update",
        id: task.id,
        revision: 1,
        patch: { title: "New title" },
      }),
    );
  });

  it("keeps the existing placement when editing without placement choices and confirms copying", async () => {
    const { save } = taskCard({ placement: undefined });
    expect(screen.queryByText(labels.copied, { exact: true })).not.toBeInTheDocument();

    const clipboard = Object.getOwnPropertyDescriptor(navigator, "clipboard");
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    try {
      fireEvent.click(screen.getByRole("button", { name: labels.copyIdentifier }));
      expect(await screen.findByText(labels.copied, { exact: true })).toBeVisible();
      expect(writeText).toHaveBeenCalledExactlyOnceWith("HOME-1");
    } finally {
      if (clipboard) Object.defineProperty(navigator, "clipboard", clipboard);
      else Reflect.deleteProperty(navigator, "clipboard");
    }

    fireEvent.click(screen.getByRole("button", { name: labels.edit }));
    expect(screen.queryByRole("combobox", { name: labels.project })).not.toBeInTheDocument();
    fireEvent.change(screen.getByRole("textbox", { name: labels.title }), {
      target: { value: "Review the garden" },
    });
    fireEvent.click(screen.getByRole("button", { name: messages.common.save }));

    await waitFor(() =>
      expect(save).toHaveBeenCalledExactlyOnceWith({
        type: "update",
        id: task.id,
        revision: 1,
        patch: { title: "Review the garden" },
      }),
    );
  });
});
