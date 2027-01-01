import React, { type ComponentProps, type ReactNode } from "react";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { describe, expect, it, vi } from "vitest";
import type {
  TimeTask,
  TimeTaskAction,
  TimeTaskDetail,
  TimeTaskState,
} from "@/hooks/use-time-tasks";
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
  const { rerender } = render(localized(<TaskCreateDialog {...props} />));
  return {
    save,
    close,
    update(next: Partial<ComponentProps<typeof TaskCreateDialog>>) {
      rerender(localized(<TaskCreateDialog {...props} {...next} />));
    },
  };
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
    expect(team).toBeEnabled();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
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

  it("creates directly in a project when its directions are available but the user leaves them blank", async () => {
    const { save, close } = createDialog({ initial: { projectId: "project-2" } });
    const direction = screen.getByRole("combobox", { name: labels.direction });
    expect(direction).toBeEnabled();
    expect(direction).toHaveDisplayValue(labels.noDirection);
    expect(within(direction).getByRole("option", { name: "Research" })).toBeVisible();

    await act(async () => submitForm());
    expect(save).toHaveBeenCalledExactlyOnceWith({
      type: "create",
      title: "Plan a release",
      teamId: "team-1",
      requestId: expect.any(String),
      fields: { project_id: "project-2", direction_id: null },
    });
    expect(close).toHaveBeenCalledOnce();
  });

  it("keeps an unscoped single team and the project selector editable", () => {
    createDialog({ teams: [teams[0]] });
    const team = screen.getByRole("combobox", { name: labels.team });
    expect(team).toBeEnabled();
    expect(team).toHaveValue(teams[0].id);
    expect(within(team).getAllByRole("option")).toHaveLength(1);
    expect(screen.getByRole("combobox", { name: labels.project })).toBeEnabled();
  });

  it("allows switching between two eligible teams without unlocking the project", async () => {
    const onTeamChange = vi.fn();
    const { save } = createDialog({
      initial: { projectId: projects[0].id, teamId: teams[0].id },
      projectScope: { chooseTeamAgain: false, onTeamChange },
    });
    const team = screen.getByRole("combobox", { name: labels.team });
    const project = screen.getByRole("combobox", { name: labels.project });
    expect(team).toBeEnabled();
    expect(project).toBeDisabled();
    expect(project).toHaveValue(projects[0].id);
    expect(
      within(team)
        .getAllByRole("option")
        .map((option) => option.textContent),
    ).toEqual([teams[0].name, teams[1].name]);

    fireEvent.change(team, { target: { value: teams[1].id } });
    expect(team).toHaveValue(teams[1].id);
    expect(onTeamChange).toHaveBeenCalledOnce();
    await act(async () => submitForm());
    expect(save).toHaveBeenCalledExactlyOnceWith({
      type: "create",
      title: "Plan a release",
      teamId: teams[1].id,
      requestId: expect.any(String),
      fields: { project_id: projects[0].id, direction_id: null },
    });
  });

  it.each([
    ["the chosen team disappears", teams[1], false],
    ["the server asks for confirmation again", teams[0], true],
  ] as const)(
    "keeps the draft and requires a new selection when %s",
    async (_, remaining, chooseTeamAgain) => {
      const onTeamChange = vi.fn();
      const projectScope = { chooseTeamAgain: false, onTeamChange };
      const { save, update } = createDialog({
        initial: { projectId: projects[0].id, teamId: teams[0].id },
        teams: [teams[0]],
        projectScope,
      });
      const title = screen.getByRole("textbox", { name: labels.title });
      const team = screen.getByRole("combobox", { name: labels.team });
      const create = screen.getByRole("button", { name: labels.create });
      expect(team).toBeDisabled();
      fireEvent.change(title, { target: { value: "A draft worth keeping" } });

      update({ teams: [remaining], projectScope: { chooseTeamAgain, onTeamChange } });

      expect(title).toHaveValue("A draft worth keeping");
      expect(team).toBeEnabled();
      expect(team).toHaveValue("");
      expect(within(team).getByRole("option", { name: labels.chooseTeam })).toBeDisabled();
      expect(create).toBeDisabled();
      fireEvent.change(team, { target: { value: remaining.id } });
      update({ teams: [remaining], projectScope });
      expect(team).toHaveValue(remaining.id);
      expect(team).toBeDisabled();
      expect(
        within(team).queryByRole("option", { name: labels.chooseTeam }),
      ).not.toBeInTheDocument();

      await act(async () => fireEvent.click(create));
      expect(save).toHaveBeenCalledExactlyOnceWith({
        type: "create",
        title: "A draft worth keeping",
        teamId: remaining.id,
        requestId: expect.any(String),
        fields: { project_id: projects[0].id, direction_id: null },
      });
    },
  );

  it.each([true, false])("handles Escape with an active save set to %s", (busy) => {
    const { close } = createDialog({ busy, error: "The prior save failed" });
    expect(screen.getByRole("alert")).toHaveTextContent("The prior save failed");
    const cancel = screen.getByRole("button", { name: messages.common.cancel });
    if (busy) expect(cancel).toBeDisabled();
    else expect(cancel).toBeEnabled();
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    expect(close).toHaveBeenCalledTimes(busy ? 0 : 1);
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

it("enters edit mode once after saving becomes available and stays closed after Cancel", () => {
  const { save, update } = taskCard({ initialEdit: true, busy: true });
  expect(screen.queryByRole("textbox", { name: labels.title })).not.toBeInTheDocument();

  update({ busy: false });

  const title = screen.getByRole("textbox", { name: labels.title });
  expect(title).toHaveValue(detail.title);
  fireEvent.change(title, { target: { value: "Unsaved planting plan" } });
  expect(title).toHaveValue("Unsaved planting plan");
  fireEvent.click(screen.getByRole("button", { name: messages.common.cancel }));
  expect(screen.queryByRole("textbox", { name: labels.title })).not.toBeInTheDocument();
  expect(screen.getByRole("heading", { name: detail.title })).toBeVisible();
  expect(save).not.toHaveBeenCalled();
});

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
      task: { ...task, parent_task_id: "old-parent" },
      detail: {
        ...detail,
        team_id: "team-2",
        project_id: null,
        direction_id: null,
        parent_task_id: null,
        delegate_member_id: null,
      },
    });
    fireEvent.click(screen.getByRole("button", { name: labels.edit }));

    expect(screen.getByRole("combobox", { name: labels.team })).toHaveValue("team-2");
    const project = screen.getByRole("combobox", { name: labels.project });
    expect(project).toHaveDisplayValue(labels.noProject);
    expect(within(project).queryByRole("option", { name: labels.unavailableProject })).toBeNull();
    const direction = screen.getByRole("combobox", { name: labels.direction });
    expect(direction).toHaveDisplayValue(labels.noDirection);
    expect(
      within(direction).queryByRole("option", { name: labels.unavailableDirection }),
    ).toBeNull();
    expect(direction).toBeDisabled();
    expect(screen.getByRole("combobox", { name: delegateLabel })).toHaveValue("");
  });

  it("retains a shared assignee, delegate, and estimate when moving between compatible teams", async () => {
    const { save } = taskCard({
      placement: {
        ...placement,
        teamMembers: [
          placement.teamMembers[0],
          {
            ...placement.teamMembers[1],
            people: [...workPeople, ...homePeople],
            delegates: [...workDelegates, ...homeDelegates],
            estimateUnit: "points_linear",
          },
        ],
      },
    });
    fireEvent.click(screen.getByRole("button", { name: labels.edit }));
    fireEvent.change(screen.getByRole("combobox", { name: labels.team }), {
      target: { value: "team-2" },
    });

    expect(screen.getByRole("combobox", { name: labels.assignee })).toHaveDisplayValue(
      "Home teammate",
    );
    expect(screen.getByRole("combobox", { name: delegateLabel })).toHaveDisplayValue("Home agent");
    expect(screen.getByRole("combobox", { name: labels.estimate })).toHaveValue("3");
    await act(async () =>
      fireEvent.click(screen.getByRole("button", { name: messages.common.save })),
    );
    expect(save).toHaveBeenCalledExactlyOnceWith({
      type: "update",
      id: task.id,
      revision: 1,
      patch: { team_id: "team-2" },
    });
    expect(screen.getByRole("button", { name: labels.edit })).toBeVisible();
  });

  it("uses current team people and delegates when the per-team selection data has not loaded", async () => {
    const { save } = taskCard({ placement: { ...placement, teamMembers: undefined } });
    fireEvent.click(screen.getByRole("button", { name: labels.edit }));
    const assignee = screen.getByRole("combobox", { name: labels.assignee });
    const delegate = screen.getByRole("combobox", { name: delegateLabel });
    expect(assignee).toHaveDisplayValue("Home teammate");
    expect(delegate).toHaveDisplayValue("Home agent");

    fireEvent.change(screen.getByRole("combobox", { name: labels.team }), {
      target: { value: "team-2" },
    });
    expect(assignee).toHaveDisplayValue(labels.unassigned);
    expect(delegate).toHaveDisplayValue(labels.none);
    expect(
      within(assignee)
        .getAllByRole("option")
        .map((option) => option.textContent),
    ).toEqual([labels.unassigned]);
    expect(
      within(delegate)
        .getAllByRole("option")
        .map((option) => option.textContent),
    ).toEqual([labels.none]);
    expect(screen.getByRole("combobox", { name: labels.estimate })).toHaveValue("3");
    await act(async () =>
      fireEvent.click(screen.getByRole("button", { name: messages.common.save })),
    );
    expect(save).toHaveBeenCalledExactlyOnceWith({
      type: "update",
      id: task.id,
      revision: 1,
      patch: { team_id: "team-2", assignee_member_id: null, delegate_member_id: null },
    });
  });

  it.each([
    [labels.assignee, workPeople[0], homePeople[0]],
    [delegateLabel, workDelegates[0], homeDelegates[0]],
  ] as const)(
    "keeps a changed %s draft open when the selected person becomes unavailable",
    async (label, removed, previous) => {
      const { save, update } = taskCard({
        placement: {
          ...placement,
          teamMembers: [
            {
              ...placement.teamMembers[0],
              people: [...homePeople, ...workPeople],
              delegates: [...homeDelegates, ...workDelegates],
            },
          ],
        },
      });
      fireEvent.click(screen.getByRole("button", { name: labels.edit }));
      const person = screen.getByRole("combobox", { name: label });
      fireEvent.change(person, { target: { value: removed.id } });
      const title = screen.getByRole<HTMLInputElement>("textbox", { name: labels.title });
      fireEvent.change(title, { target: { value: "Prepare the garden" } });
      const submit = screen.getByRole("button", { name: messages.common.save });
      expect(submit).toBeEnabled();

      update({ placement });

      expect(person).toHaveValue(removed.id);
      expect(within(person).getByRole("option", { name: labels.unavailableMember })).toBeDisabled();
      expect(submit).toBeDisabled();
      fireEvent.submit(title.form!);
      expect(save).not.toHaveBeenCalled();

      fireEvent.change(person, { target: { value: previous.id } });
      await act(async () => fireEvent.click(submit));
      expect(save).toHaveBeenCalledExactlyOnceWith({
        type: "update",
        id: task.id,
        revision: 1,
        patch: { title: "Prepare the garden" },
      });
      expect(screen.getByRole("button", { name: labels.edit })).toBeVisible();
    },
  );

  it.each(["team", "project", "direction", "catalog"] as const)(
    "holds a move when its destination %s becomes unavailable",
    (missing) => {
      const direction = { id: "direction-4", name: "Seedbed", projectId: "project-1" };
      const available = { ...placement, directions: [...directions, direction] };
      const { save, update } = taskCard({
        detail: missing === "project" ? { ...detail, direction_id: null } : detail,
        placement: available,
      });
      fireEvent.click(screen.getByRole("button", { name: labels.edit }));
      const controls = {
        team: [labels.team, "team-2"],
        project: [labels.project, "project-2"],
        direction: [labels.direction, direction.id],
        catalog: [labels.team, "team-2"],
      };
      const [name, value] = controls[missing];
      fireEvent.change(screen.getByRole("combobox", { name }), { target: { value } });
      const submit = screen.getByRole("button", { name: messages.common.save });
      expect(submit).toBeEnabled();

      update({
        placement:
          missing === "catalog"
            ? undefined
            : {
                ...available,
                teams: missing === "team" ? [teams[0]] : teams,
                projects: missing === "project" ? [projects[0]] : projects,
                directions: missing === "direction" ? directions : available.directions,
              },
      });

      expect(submit).toBeDisabled();
      expect(save).not.toHaveBeenCalled();
    },
  );

  it("keeps a rebased move unsaved when the task has acquired an inherited placement", () => {
    const { save, update } = taskCard();
    fireEvent.click(screen.getByRole("button", { name: labels.edit }));
    fireEvent.change(screen.getByRole("combobox", { name: labels.project }), {
      target: { value: "project-2" },
    });
    const submit = screen.getByRole("button", { name: messages.common.save });
    expect(submit).toBeEnabled();
    const attached = { parent_task_id: "parent", revision: 3 };
    update({ task: { ...task, ...attached }, detail: { ...detail, ...attached } });
    fireEvent.click(screen.getByRole("button", { name: labels.keepDraft }));

    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.queryByRole("combobox", { name: labels.project })).not.toBeInTheDocument();
    expect(submit).toBeDisabled();
    fireEvent.submit(submit.closest("form")!);
    expect(save).not.toHaveBeenCalled();
  });

  it("allows updating a title without moving a task from its unavailable placement", async () => {
    const { save } = taskCard({
      detail: {
        ...detail,
        project_id: "archived-project",
        direction_id: "archived-direction",
        assignee_member_id: "former-person",
        delegate_member_id: "former-agent",
      },
    });
    fireEvent.click(screen.getByRole("button", { name: labels.edit }));
    expect(screen.getByRole("option", { name: labels.unavailableProject })).toBeDisabled();
    expect(screen.getByRole("option", { name: labels.unavailableDirection })).toBeDisabled();
    expect(screen.getAllByRole("option", { name: labels.unavailableMember })).toHaveLength(2);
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
      writeText.mockRejectedValueOnce(new Error("Clipboard denied"));
      await act(async () =>
        fireEvent.click(screen.getByRole("button", { name: labels.copyIdentifier })),
      );
      expect(screen.queryByText(labels.copied, { exact: true })).not.toBeInTheDocument();
      Reflect.deleteProperty(navigator, "clipboard");
      fireEvent.click(screen.getByRole("button", { name: labels.copyIdentifier }));
      expect(writeText).toHaveBeenCalledTimes(2);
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

it("keeps status changes on the latest detail revision even with a duplicate status in the workflow", async () => {
  const todo: TimeTaskState = {
    id: task.state_id,
    team_id: task.team_id,
    name: "Todo",
    type: "unstarted",
    color: "slate",
    position: 0,
    is_type_default: true,
  };
  const done = { ...todo, id: "done", name: "Done", type: "completed", position: 1 };
  const duplicate = {
    ...done,
    id: "duplicate",
    name: "Duplicate",
    position: 2,
    is_duplicate_state: true,
  };
  const states = [todo, done, duplicate];
  const updated = { ...task, revision: 3 };
  const { update, save } = taskCard({ states, task: updated });
  const status = screen.getByRole("combobox", { name: labels.status });
  expect(status).toHaveDisplayValue("Todo");
  expect(status).toBeDisabled();

  update({ states, task: updated, detail: { ...detail, revision: updated.revision } });
  expect(status).toBeEnabled();
  await act(async () => fireEvent.change(status, { target: { value: done.id } }));
  expect(save).toHaveBeenCalledExactlyOnceWith({
    type: "update",
    id: task.id,
    revision: updated.revision,
    patch: { state_id: done.id },
  });
  update({
    states,
    task: updated,
    detail: { ...detail, revision: updated.revision, state_id: duplicate.id },
  });
  expect(status).toHaveDisplayValue("Duplicate");
  expect(status).toBeDisabled();
});

it("keeps editing on an IME Enter or keyboard repeat and advances after one committed save", async () => {
  const newSibling = vi.fn();
  const { save } = taskCard({ newSibling });
  fireEvent.click(screen.getByRole("button", { name: labels.edit }));
  const title = screen.getByRole("textbox", { name: labels.title });
  fireEvent.change(title, { target: { value: "Prepare the garden" } });

  fireEvent.keyDown(title, { key: "Enter", isComposing: true });
  fireEvent.keyDown(title, { key: "Enter", repeat: true });
  expect(save).not.toHaveBeenCalled();
  expect(screen.getByRole("textbox", { name: labels.title })).toHaveValue("Prepare the garden");

  await act(async () => fireEvent.keyDown(title, { key: "Enter" }));
  expect(save).toHaveBeenCalledExactlyOnceWith({
    type: "update",
    id: task.id,
    revision: 1,
    patch: { title: "Prepare the garden" },
  });
  expect(newSibling).toHaveBeenCalledExactlyOnceWith({
    teamId: task.team_id,
    projectId: task.project_id,
    directionId: task.direction_id,
  });
  expect(screen.queryByRole("textbox", { name: labels.title })).not.toBeInTheDocument();
});

it("validates the estimate before saving with the title shortcut", async () => {
  const newSibling = vi.fn();
  const { save } = taskCard({ newSibling, unit: "minutes", placement: undefined });
  fireEvent.click(screen.getByRole("button", { name: labels.edit }));
  const title = screen.getByRole("textbox", { name: labels.title });
  const estimate = screen.getByRole("spinbutton", { name: labels.estimate });
  fireEvent.change(estimate, { target: { value: "0" } });
  fireEvent.keyDown(title, { key: "Enter" });
  expect(estimate).toBeInvalid();
  expect(save).not.toHaveBeenCalled();
  expect(newSibling).not.toHaveBeenCalled();

  fireEvent.change(estimate, { target: { value: "15" } });
  await act(async () => fireEvent.keyDown(title, { key: "Enter" }));
  expect(save).toHaveBeenCalledExactlyOnceWith({
    type: "update",
    id: task.id,
    revision: 1,
    patch: { estimate: 15 },
  });
  expect(newSibling).toHaveBeenCalledExactlyOnceWith({
    teamId: task.team_id,
    projectId: task.project_id,
    directionId: task.direction_id,
  });
});

it.each([false, true])(
  "saves with Enter (Shift: %s) when creation shortcuts are unavailable",
  async (shiftKey) => {
    const { save } = taskCard();
    fireEvent.click(screen.getByRole("button", { name: labels.edit }));
    const title = screen.getByRole("textbox", { name: labels.title });
    fireEvent.change(title, { target: { value: "Garden prep" } });
    await act(async () => fireEvent.keyDown(title, { key: "Enter", shiftKey }));

    expect(save).toHaveBeenCalledExactlyOnceWith({
      type: "update",
      id: task.id,
      revision: 1,
      patch: { title: "Garden prep" },
    });
    expect(screen.getByRole("button", { name: labels.edit })).toBeVisible();
  },
);

it("keeps the active save isolated when the user closes the task before it completes", async () => {
  const close = vi.fn();
  const newSibling = vi.fn();
  const pending = Promise.withResolvers<boolean>();
  const { save } = taskCard({ close, newSibling });
  save.mockReturnValueOnce(pending.promise);
  fireEvent.click(screen.getByRole("button", { name: labels.edit }));
  const title = screen.getByRole("textbox", { name: labels.title });
  fireEvent.change(title, { target: { value: "Prepare the garden" } });
  fireEvent.keyDown(title, { key: "Enter" });

  expect(title).toBeDisabled();
  expect(screen.getByRole("button", { name: labels.saving })).toBeDisabled();
  expect(save).toHaveBeenCalledExactlyOnceWith({
    type: "update",
    id: task.id,
    revision: 1,
    patch: { title: "Prepare the garden" },
  });
  fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
  expect(close).toHaveBeenCalledOnce();
  await act(async () => pending.resolve(true));
  expect(newSibling).not.toHaveBeenCalled();
  expect(screen.queryByRole("textbox", { name: labels.title })).not.toBeInTheDocument();
});

it("discards unsaved edits on Escape before dismissing the task card on a second Escape", () => {
  const close = vi.fn();
  const { save } = taskCard({ close });
  fireEvent.click(screen.getByRole("button", { name: labels.edit }));
  fireEvent.change(screen.getByRole("textbox", { name: labels.title }), {
    target: { value: "Temporary title" },
  });
  const dialog = screen.getByRole("dialog", { name: task.title });
  fireEvent.keyDown(dialog, { key: "Escape" });
  expect(close).not.toHaveBeenCalled();
  expect(save).not.toHaveBeenCalled();
  expect(within(dialog).queryByRole("textbox", { name: labels.title })).not.toBeInTheDocument();
  expect(within(dialog).getByRole("heading", { name: task.title })).toBeVisible();
  fireEvent.keyDown(dialog, { key: "Escape" });
  expect(close).toHaveBeenCalledOnce();
});

it.each([
  ["offline", { offline: true }],
  ["permission revoked", { canWrite: false }],
] as const)(
  "keeps a second draft local when the card closes with %s during an active write",
  async (_condition, props) => {
    vi.useFakeTimers();
    try {
      const close = vi.fn();
      const pending = Promise.withResolvers<boolean>();
      const { save, update } = taskCard({ close });
      save.mockReturnValueOnce(pending.promise);
      fireEvent.click(screen.getByRole("button", { name: labels.edit }));
      const description = screen.getByRole("textbox", { name: labels.description });
      fireEvent.change(description, { target: { value: "First draft" } });
      await act(async () => vi.advanceTimersByTimeAsync(700));
      expect(screen.getByRole("status")).toHaveTextContent(
        messages.time.taskEditor.savingDescription,
      );
      expect(screen.getByRole("button", { name: messages.common.cancel })).toBeDisabled();

      fireEvent.change(description, { target: { value: "Second draft" } });
      update(props);
      expect(screen.getByRole("button", { name: messages.common.save })).toBeDisabled();
      fireEvent.click(screen.getByRole("button", { name: "Close" }));
      await act(async () => pending.resolve(true));
      await act(async () => vi.advanceTimersByTimeAsync(700));
      expect(close).toHaveBeenCalledOnce();
      expect(save).toHaveBeenCalledExactlyOnceWith({
        type: "update",
        id: task.id,
        revision: 1,
        patch: { description: "First draft" },
      });
      expect(description).toHaveValue("Second draft");
    } finally {
      vi.useRealTimers();
    }
  },
);

it("prefers stale and offline feedback over a prior save error", () => {
  const { update } = taskCard();
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: labels.edit }));
  const error = "The previous move was rejected";
  update({ error });
  expect(screen.getByRole("alert").textContent).toBe(error);

  const newer = { ...task, revision: 3 };
  update({ task: newer, error });
  expect(screen.getByRole("alert")).toHaveTextContent(labels.stale);
  expect(screen.queryByText(error)).not.toBeInTheDocument();

  update({ task: newer, error, offline: true });
  expect(screen.getAllByRole("alert").map((alert) => alert.textContent)).toEqual([
    expect.stringContaining(labels.stale),
    labels.offline,
  ]);
  expect(screen.queryByText(error)).not.toBeInTheDocument();
});

it("opens blockers by ID and counts subtasks closed by workflow status alone", () => {
  const closed: TimeTaskState = {
    id: "closed",
    team_id: task.team_id,
    name: "Reviewed",
    type: "completed",
    color: "green",
    position: 1,
    is_type_default: true,
  };
  const open = { ...closed, id: task.state_id, name: "Todo", type: "unstarted", position: 0 };
  const selectTask = vi.fn();
  const { update } = taskCard({
    states: [open, closed],
    subtasks: [
      { task: { ...task, id: "open-child", title: "Refill pond" }, identifier: "HOME-2" },
      {
        task: { ...task, id: "closed-child", title: "Gather seeds", state_id: closed.id },
        identifier: "HOME-3",
      },
      { task: { ...task, id: "another-child", title: "Water seedlings" }, identifier: "HOME-4" },
    ],
    blockers: [
      { id: "material", label: "HOME-15 · Order soil" },
      { id: "weather", label: "HOME-18 · Wait for dry weather" },
    ],
    selectTask,
  });
  expect(screen.getByText("1/3 closed", { exact: true })).toBeVisible();
  expect(screen.getByText(labels.relation.blockedBy, { exact: true })).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "HOME-18 · Wait for dry weather" }));
  expect(selectTask).toHaveBeenCalledExactlyOnceWith("weather");
  update({ blockers: [] });
  expect(screen.queryByText(labels.relation.blockedBy, { exact: true })).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "HOME-15 · Order soil" })).not.toBeInTheDocument();
});

it("pauses an unsuccessful description autosave until the user explicitly retries", async () => {
  vi.useFakeTimers();
  try {
    const { save } = taskCard();
    save.mockResolvedValueOnce(false);
    fireEvent.click(screen.getByRole("button", { name: labels.edit }));
    const editor = messages.time.taskEditor;
    expect(screen.getByRole("status")).toHaveTextContent(editor.descriptionAutosave);
    const description = screen.getByRole("textbox", { name: labels.description });
    fireEvent.change(description, { target: { value: "Prepare beds first" } });
    expect(screen.getByRole("status")).toHaveTextContent(editor.descriptionAutosave);
    await act(async () => vi.advanceTimersByTimeAsync(700));
    expect(screen.getByRole("status")).toHaveTextContent(editor.descriptionNeedsSave);
    expect(description).toHaveValue("Prepare beds first");
    await act(async () => vi.advanceTimersByTimeAsync(700));
    expect(save).toHaveBeenCalledTimes(1);

    await act(async () =>
      fireEvent.click(screen.getByRole("button", { name: messages.common.save })),
    );
    expect(save.mock.calls).toEqual([
      [{ type: "update", id: task.id, revision: 1, patch: { description: "Prepare beds first" } }],
      [{ type: "update", id: task.id, revision: 1, patch: { description: "Prepare beds first" } }],
    ]);
    expect(screen.getByRole("button", { name: labels.edit })).toBeVisible();
  } finally {
    vi.useRealTimers();
  }
});

it("waits for the description autosave before submitting updated task fields", async () => {
  vi.useFakeTimers();
  try {
    const pending = Promise.withResolvers<boolean>();
    const { save } = taskCard();
    save.mockReturnValueOnce(pending.promise);
    fireEvent.click(screen.getByRole("button", { name: labels.edit }));
    fireEvent.change(screen.getByRole("textbox", { name: labels.description }), {
      target: { value: "Prepare the beds" },
    });
    await act(async () => vi.advanceTimersByTimeAsync(700));

    const submit = screen.getByRole("button", { name: messages.common.save });
    const title = screen.getByRole("textbox", { name: labels.title });
    expect(screen.getByRole("status")).toHaveTextContent(
      messages.time.taskEditor.savingDescription,
    );
    expect(submit).toBeDisabled();
    expect(title).toBeEnabled();
    fireEvent.change(title, { target: { value: "Prepare the orchard" } });
    fireEvent.keyDown(title, { key: "Enter" });
    expect(save).toHaveBeenCalledExactlyOnceWith({
      type: "update",
      id: task.id,
      revision: 1,
      patch: { description: "Prepare the beds" },
    });

    await act(async () => pending.resolve(true));
    expect(submit).toBeEnabled();
    await act(async () => fireEvent.click(submit));
    expect(save).toHaveBeenLastCalledWith({
      type: "update",
      id: task.id,
      revision: 2,
      patch: { title: "Prepare the orchard" },
    });
    expect(screen.getByRole("button", { name: labels.edit })).toBeVisible();
  } finally {
    vi.useRealTimers();
  }
});

it("offers to save a retained description only after the user rebases the draft", async () => {
  vi.useFakeTimers();
  try {
    const { save, update } = taskCard();
    save.mockResolvedValueOnce(false);
    fireEvent.click(screen.getByRole("button", { name: labels.edit }));
    const description = screen.getByRole("textbox", { name: labels.description });
    fireEvent.change(description, { target: { value: "Plant in April" } });
    await act(async () => vi.advanceTimersByTimeAsync(700));
    expect(screen.getByRole("status")).toHaveTextContent(
      messages.time.taskEditor.descriptionNeedsSave,
    );

    const newer = { ...task, revision: 2 };
    update({ task: newer, detail: { ...detail, revision: 2 } });
    expect(screen.getByRole("alert")).toHaveTextContent(labels.stale);
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: messages.common.save })).toBeDisabled();
    expect(description).toHaveValue("Plant in April");

    fireEvent.click(screen.getByRole("button", { name: labels.keepDraft }));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent(
      messages.time.taskEditor.descriptionNeedsSave,
    );
    await act(async () =>
      fireEvent.click(screen.getByRole("button", { name: messages.common.save })),
    );
    expect(save).toHaveBeenLastCalledWith({
      type: "update",
      id: task.id,
      revision: 2,
      patch: { description: "Plant in April" },
    });
  } finally {
    vi.useRealTimers();
  }
});

it("keeps edits paused until the updated task detail arrives and then rebases onto its revision", async () => {
  const { save, update } = taskCard();
  fireEvent.click(screen.getByRole("button", { name: labels.edit }));
  fireEvent.change(screen.getByRole("textbox", { name: labels.title }), {
    target: { value: "Prepare the garden" },
  });
  const latest = { ...task, revision: 3 };
  update({ task: latest });

  const keepDraft = screen.getByRole("button", { name: labels.keepDraft });
  const submit = screen.getByRole("button", { name: messages.common.save });
  expect(screen.getByRole("alert")).toHaveTextContent(messages.common.loading);
  expect(keepDraft).toBeDisabled();
  expect(submit).toBeDisabled();
  expect(save).not.toHaveBeenCalled();

  update({ task: latest, detail: { ...detail, revision: 3, title: "Server title" } });
  const alert = within(screen.getByRole("alert"));
  expect(alert.getByText("Server title", { exact: true })).toBeVisible();
  expect(alert.getByText(messages.time.taskEditor.emptyDescription, { exact: true })).toBeVisible();
  expect(keepDraft).toBeEnabled();
  fireEvent.click(keepDraft);
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  expect(screen.getByRole("status")).toHaveTextContent(
    messages.time.taskEditor.descriptionAutosave,
  );
  expect(screen.getByRole("textbox", { name: labels.title })).toHaveValue("Prepare the garden");
  await act(async () => fireEvent.click(submit));
  expect(save).toHaveBeenCalledExactlyOnceWith({
    type: "update",
    id: task.id,
    revision: 3,
    patch: { title: "Prepare the garden" },
  });
});

it.each([
  ["minutes", 17, "17 min", "home-person", "Home teammate", "home-agent", "Home agent"],
  ["points_tshirt", 5, "L", "former", "Unavailable member", "former-agent", "Unavailable member"],
  ["points_tshirt", 7, "7", null, "Unassigned", null, "None"],
  ["legacy", 8, "8", null, "Unassigned", null, "None"],
  ["points_tshirt", null, "None", null, "Unassigned", null, "None"],
] as const)(
  "shows %s estimate %s alongside the task’s assignee and delegate",
  (unit, estimate, display, assignee, assigneeDisplay, delegate, delegateDisplay) => {
    taskCard({
      unit,
      detail: { ...detail, estimate, assignee_member_id: assignee, delegate_member_id: delegate },
    });
    const definition = (label: string) =>
      screen.getByText(label, { selector: "dt" }).nextElementSibling;
    expect(definition(labels.estimate)).toHaveTextContent(new RegExp(`^${display}$`));
    expect(definition(labels.assignee)).toHaveTextContent(new RegExp(`^${assigneeDisplay}$`));
    expect(definition(messages.time.taskEditor.delegate)).toHaveTextContent(
      new RegExp(`^${delegateDisplay}$`),
    );
  },
);
