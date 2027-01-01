import React, { useState } from "react";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { TimeTaskError } from "@/hooks/use-time-tasks";
import type { TimeWorkspace } from "@/hooks/use-time-workspace";
import messages from "@/messages/en.json";
import { ProjectTaskDialog } from "./project-task-dialog";

const hooks = vi.hoisted(() => ({ catalog: vi.fn(), mutation: vi.fn(), mutateAsync: vi.fn() }));
vi.mock("@/hooks/use-time-catalog", () => ({ useTimeCatalog: hooks.catalog }));
vi.mock("@/hooks/use-time-tasks", async (load) => ({
  ...(await load<typeof import("@/hooks/use-time-tasks")>()),
  useTimeTaskMutation: hooks.mutation,
}));
vi.mock("./tasks", () => ({
  TimeTaskOverlay: ({
    taskId,
    edit,
    onClose,
  }: {
    taskId: string;
    edit?: boolean;
    onClose: () => void;
  }) => (
    <div role="dialog" aria-label={edit ? "Edit task" : "Task details"}>
      <h2>{taskId}</h2>
      <button onClick={onClose}>Close task</button>
    </div>
  ),
}));

const workspace = {
  workspace: { id: "family" },
  me: { id: "member", role: "member", kind: "human", status: "active" },
  teams: ["A", "B", "Other", "Archived", "Nonmember"].map((name) => ({
    id: name,
    name,
    archived_at: name === "Archived" ? "2027-01-01" : null,
  })),
  links: ["A", "B", "Other", "Archived", "Nonmember"].map((team_id) => ({
    team_id,
    member_id: team_id === "Nonmember" ? "another-member" : "member",
  })),
} as TimeWorkspace;
const project = { id: "project", name: "Workshop", status: "started", deleted_at: null };
const direction = {
  id: "direction",
  name: "Preparation",
  project_id: "project",
  parent_id: null,
  closed_at: null,
  deleted_at: null,
};
const labels = messages.time.task;
const otherProject = { ...project, id: "another-project", name: "Elsewhere" };

function catalog(linked: string[] = ["A", "B", "Archived", "Nonmember"]) {
  return {
    data: {
      projects: [otherProject, project],
      directions: [direction],
      teams: [
        { team_id: "Other", project_id: otherProject.id },
        ...linked.map((team_id) => ({ team_id, project_id: project.id })),
      ],
    },
  };
}

type Options = Partial<React.ComponentProps<typeof ProjectTaskDialog>>;

function open(overrides: Options = {}) {
  const onClose = vi.fn();
  const onCreated = vi.fn();

  function Host({ options }: { options: Options }) {
    const [visible, setVisible] = useState(true);
    if (!visible) return null;
    return (
      <ProjectTaskDialog
        data={workspace}
        projectId={project.id}
        onCreated={onCreated}
        {...options}
        onClose={() => {
          options.onClose?.();
          onClose();
          setVisible(false);
        }}
      />
    );
  }

  const tree = (options: Options) => (
    <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
      <Host options={options} />
    </NextIntlClientProvider>
  );
  const { rerender } = render(tree(overrides));
  return { onClose, onCreated, refresh: (options = overrides) => rerender(tree(options)) };
}

function startDraft() {
  const title = screen.getByRole("textbox", { name: labels.title });
  fireEvent.change(title, { target: { value: "Gather props" } });
  return title;
}

describe("Project task dialog", () => {
  beforeEach(() => {
    hooks.catalog.mockReset().mockReturnValue(catalog());
    hooks.mutateAsync.mockReset().mockResolvedValue("task-1");
    hooks.mutation.mockReset().mockReturnValue({ mutateAsync: hooks.mutateAsync, reset: vi.fn() });
  });

  it("submits the fixed project and chosen linked team and directs the caller to the new task", async () => {
    const { onClose, onCreated } = open({ directionId: direction.id });
    const team = screen.getByRole("combobox", { name: labels.team });
    const projectInput = screen.getByRole("combobox", { name: labels.project });
    expect(projectInput).toBeDisabled();
    expect(projectInput).toHaveValue(project.id);
    expect(screen.getByRole("combobox", { name: labels.direction })).toHaveValue(direction.id);
    expect(
      within(team)
        .getAllByRole("option")
        .map(({ textContent }) => textContent),
    ).toEqual([labels.chooseTeam, "A", "B"]);
    const create = screen.getByRole("button", { name: labels.create });
    expect(create).toBeDisabled();
    fireEvent.change(team, { target: { value: "B" } });
    fireEvent.change(screen.getByRole("textbox", { name: labels.title }), {
      target: { value: "Gather props" },
    });
    fireEvent.click(create);
    await waitFor(() => expect(onCreated).toHaveBeenCalledWith("task-1", direction.id));
    expect(hooks.mutateAsync).toHaveBeenCalledExactlyOnceWith({
      type: "create",
      teamId: "B",
      title: "Gather props",
      requestId: expect.any(String),
      fields: { project_id: project.id, direction_id: direction.id },
      requireLinkedProjectTeam: true,
    });
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("keeps the draft and asks for another team after the link is revoked", async () => {
    hooks.mutateAsync.mockImplementationOnce(async () => {
      hooks.catalog.mockReturnValue(catalog(["B"]));
      throw new TimeTaskError("PT409");
    });
    const { onClose, onCreated } = open();
    const team = screen.getByRole("combobox", { name: labels.team });
    const taskTitle = screen.getByRole("textbox", { name: labels.title });
    const create = screen.getByRole("button", { name: labels.create });
    fireEvent.change(team, { target: { value: "A" } });
    fireEvent.change(taskTitle, { target: { value: "Gather props" } });
    fireEvent.click(create);
    expect(await screen.findByRole("alert")).toHaveTextContent(labels.projectTeamUnavailable);
    expect(taskTitle).toHaveValue("Gather props");
    expect(team).toHaveValue("");
    expect(within(team).queryByRole("option", { name: "A" })).toBeNull();
    expect(create).toBeDisabled();
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.change(team, { target: { value: "B" } });
    fireEvent.click(create);
    await waitFor(() => expect(onCreated).toHaveBeenCalledWith("task-1", undefined));
  });

  it("preselects the sole eligible team and creates nothing when dismissed", () => {
    hooks.catalog.mockReturnValue(catalog(["A"]));
    const { onClose } = open();
    const team = screen.getByRole("combobox", { name: labels.team });
    expect(team).toHaveValue("A");
    expect(team).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: messages.common.cancel }));
    expect(onClose).toHaveBeenCalledOnce();
    expect(hooks.mutateAsync).not.toHaveBeenCalled();
  });

  it("opens the shared task card when a task ID is supplied", () => {
    open({ taskId: "task-1", edit: true });
    const card = within(screen.getByRole("dialog", { name: "Edit task" }));
    expect(card.getByRole("heading", { name: "task-1" })).toBeVisible();
    expect(screen.queryByRole("textbox", { name: labels.title })).not.toBeInTheDocument();
    fireEvent.click(card.getByRole("button", { name: "Close task" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("offers nested directions only when their parent is open and in the project", () => {
    const data = catalog().data;
    const closedParent = { ...direction, id: "closed", closed_at: "2027-01-01" };
    const foreign = { ...direction, id: "foreign", project_id: otherProject.id };
    hooks.catalog.mockReturnValue({
      data: {
        ...data,
        directions: [
          direction,
          { ...direction, id: "nested", name: "Lighting", parent_id: direction.id },
          closedParent,
          { ...direction, id: "hidden", parent_id: closedParent.id },
          foreign,
          { ...direction, id: "foreign-child", parent_id: foreign.id },
        ],
      },
    });
    open({ directionId: "nested" });
    const picker = screen.getByRole("combobox", { name: labels.direction });
    expect(picker).toHaveValue("nested");
    expect(
      within(picker)
        .getAllByRole("option")
        .map((option) => option.textContent),
    ).toEqual([labels.noDirection, direction.name, "Lighting"]);
  });

  it.each([
    ["completed", { ...project, status: "completed" }],
    ["canceled", { ...project, status: "canceled" }],
    ["deleted", { ...project, deleted_at: "2027-01-01" }],
    ["missing", otherProject],
  ])("blocks creation for a %s project", (_reason, unavailableProject) => {
    hooks.catalog.mockReturnValue({ data: { ...catalog().data, projects: [unavailableProject] } });
    open();
    startDraft();
    expect(screen.getByRole("alert")).toHaveTextContent(labels.unavailableProject);
    const projectInput = screen.getByRole("combobox", { name: labels.project });
    expect(projectInput).toHaveDisplayValue(labels.unavailableProject);
    expect(
      within(projectInput)
        .getAllByRole("option")
        .map(({ textContent }) => textContent),
    ).toEqual([labels.unavailableProject]);
    expect(screen.getByRole("button", { name: labels.create })).toBeDisabled();
  });

  it("blocks creation while loading the catalog and explains a failed refresh", () => {
    hooks.catalog.mockReturnValue({ data: undefined });
    const { refresh } = open();
    startDraft();
    expect(screen.getByRole("button", { name: labels.create })).toBeDisabled();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();

    hooks.catalog.mockReturnValue({ ...catalog(), isError: true });
    refresh();
    expect(screen.getByRole("alert")).toHaveTextContent(messages.time.catalog.loadError);
    const team = screen.getByRole("combobox", { name: labels.team });
    expect(
      within(team)
        .getAllByRole("option")
        .map((option) => option.textContent),
    ).toEqual([labels.chooseTeam]);
    expect(screen.getByRole("button", { name: labels.create })).toBeDisabled();
  });

  it.each([
    ["an agent", { kind: "agent" }],
    ["a deactivated member", { status: "deactivated" }],
    ["a guest", { role: "guest" }],
  ])("prevents %s from creating a project task", (_reason, member) => {
    open({ data: { ...workspace, me: { ...workspace.me, ...member } } });
    startDraft();
    const team = screen.getByRole("combobox", { name: labels.team });
    expect(
      within(team)
        .getAllByRole("option")
        .map((option) => option.textContent),
    ).toEqual([labels.chooseTeam]);
    expect(screen.getByRole("button", { name: labels.create })).toBeDisabled();
  });

  it.each([
    new TimeTaskError("42501"),
    Object.assign(new Error("Network error"), { code: "PT409" }),
  ])("keeps the team and draft after a nonscope save error (%j)", async (error) => {
    hooks.catalog.mockReturnValue(catalog(["A"]));
    hooks.mutateAsync.mockRejectedValueOnce(error);
    const { refresh } = open();
    const title = startDraft();
    await act(async () => fireEvent.click(screen.getByRole("button", { name: labels.create })));
    hooks.mutation.mockReturnValue({
      mutateAsync: hooks.mutateAsync,
      reset: vi.fn(),
      isError: true,
    });
    refresh();

    expect(screen.getByRole("alert")).toHaveTextContent(labels.saveError);
    expect(screen.getByRole("combobox", { name: labels.team })).toHaveValue("A");
    expect(title).toHaveValue("Gather props");
    expect(screen.getByRole("button", { name: labels.create })).toBeEnabled();
  });

  it("allows callers to omit the created-task handler", async () => {
    hooks.catalog.mockReturnValue(catalog(["A"]));
    open({ onCreated: undefined });
    startDraft();
    fireEvent.click(screen.getByRole("button", { name: labels.create }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });

  it("closes after a successful response without an ID and skips the created-task handler", async () => {
    hooks.catalog.mockReturnValue(catalog(["A"]));
    hooks.mutateAsync.mockResolvedValueOnce(undefined);
    const { onCreated } = open();
    startDraft();
    fireEvent.click(screen.getByRole("button", { name: labels.create }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(onCreated).not.toHaveBeenCalled();
  });
});
