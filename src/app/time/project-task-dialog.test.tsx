import React from "react";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { TimeTaskError } from "@/hooks/use-time-tasks";
import type { TimeWorkspace } from "@/hooks/use-time-workspace";
import messages from "@/messages/en.json";
import { ProjectTaskDialog } from "./project-task-dialog";

const hooks = vi.hoisted(() => ({ catalog: vi.fn(), mutateAsync: vi.fn() }));
vi.mock("@/hooks/use-time-catalog", () => ({ useTimeCatalog: hooks.catalog }));
vi.mock("@/hooks/use-time-tasks", async (load) => ({
  ...(await load<typeof import("@/hooks/use-time-tasks")>()),
  useTimeTaskMutation: () => ({ mutateAsync: hooks.mutateAsync, reset: vi.fn() }),
}));
vi.mock("./tasks", () => ({
  TimeTaskOverlay: ({ taskId, onClose }: { taskId: string; onClose: () => void }) => (
    <button onClick={onClose}>{taskId}</button>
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
  links: ["A", "B", "Other", "Archived"].map((team_id) => ({ team_id, member_id: "member" })),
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

function catalog(linked: string[] = ["A", "B", "Archived", "Nonmember"]) {
  return {
    data: {
      projects: [project],
      directions: [direction],
      teams: linked.map((team_id) => ({ team_id, project_id: project.id })),
    },
  };
}

function open(overrides: Partial<React.ComponentProps<typeof ProjectTaskDialog>> = {}) {
  const onClose = vi.fn();
  const onCreated = vi.fn();
  render(
    <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
      <ProjectTaskDialog
        data={workspace}
        projectId={project.id}
        onClose={onClose}
        onCreated={onCreated}
        {...overrides}
      />
    </NextIntlClientProvider>,
  );
  return { onClose, onCreated };
}

describe("Project task dialog", () => {
  beforeEach(() => {
    hooks.catalog.mockReset().mockReturnValue(catalog());
    hooks.mutateAsync.mockReset().mockResolvedValue("task-1");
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
    const { onClose } = open({ taskId: "task-1" });
    fireEvent.click(screen.getByRole("button", { name: "task-1" }));
    expect(onClose).toHaveBeenCalledOnce();
    expect(hooks.catalog).not.toHaveBeenCalled();
  });
});
