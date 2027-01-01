"use client";

import React, { useState } from "react";
import { useTranslations } from "next-intl";
import { useTimeCatalog } from "@/hooks/use-time-catalog";
import { TimeTaskError, useTimeTaskMutation } from "@/hooks/use-time-tasks";
import type { TimeWorkspace } from "@/hooks/use-time-workspace";
import { TaskCreateDialog, useTaskOffline, type TaskCreateSubmission } from "./task-dialog";
import { availableTaskDirections } from "./task-views";
import { TimeTaskOverlay } from "./tasks";

type ProjectTaskDialogProps = {
  data: TimeWorkspace;
  projectId: string;
  directionId?: string;
  taskId?: string;
  edit?: boolean;
  onClose: () => void;
  onCreated?: (id: string, directionId?: string) => void;
};

export function ProjectTaskDialog({ taskId, ...props }: ProjectTaskDialogProps) {
  if (taskId)
    return (
      <TimeTaskOverlay
        key={taskId}
        data={props.data}
        taskId={taskId}
        edit={props.edit}
        onClose={props.onClose}
      />
    );
  return <ProjectTaskCreateDialog key={`${props.projectId}/${props.directionId}`} {...props} />;
}

function ProjectTaskCreateDialog({
  data,
  projectId,
  directionId,
  onClose,
  onCreated,
}: Omit<ProjectTaskDialogProps, "taskId">) {
  const t = useTranslations("time.task");
  const catalogText = useTranslations("time.catalog");
  const catalog = useTimeCatalog(data.workspace.id);
  const mutation = useTimeTaskMutation(data.workspace.id);
  const offline = useTaskOffline();
  const [chooseTeamAgain, setChooseTeamAgain] = useState(false);
  const catalogData = catalog.isError ? undefined : catalog.data;
  const project = catalogData?.projects.find(
    ({ id, deleted_at, status }) =>
      id === projectId && !deleted_at && status !== "completed" && status !== "canceled",
  );
  const linkedTeams = new Set(
    catalogData?.teams.filter((link) => link.project_id === projectId).map((link) => link.team_id),
  );
  const memberTeams = new Set(
    data.links.filter((link) => link.member_id === data.me.id).map((link) => link.team_id),
  );
  const canWrite =
    data.me.kind === "human" &&
    data.me.status === "active" &&
    ["member", "admin", "owner"].includes(data.me.role);
  const teams =
    project && canWrite
      ? data.teams.filter(
          (team) => !team.archived_at && memberTeams.has(team.id) && linkedTeams.has(team.id),
        )
      : [];
  const projectDirections =
    catalogData?.directions.filter((direction) => direction.project_id === projectId) ?? [];
  const directions = availableTaskDirections(
    projectDirections,
    new Map(projectDirections.map((direction) => [direction.id, direction])),
  );

  async function save(action: TaskCreateSubmission) {
    try {
      const id = await mutation.mutateAsync({ ...action, requireLinkedProjectTeam: true });
      if (id) onCreated?.(id, action.fields.direction_id ?? undefined);
      return true;
    } catch (error) {
      if (error instanceof TimeTaskError && error.code === "PT409") setChooseTeamAgain(true);
      return false;
    }
  }

  const error = chooseTeamAgain
    ? t("projectTeamUnavailable")
    : catalog.isError
      ? catalogText("loadError")
      : catalogData && !project
        ? t("unavailableProject")
        : mutation.isError
          ? t("saveError")
          : null;

  return (
    <TaskCreateDialog
      initial={{ projectId, directionId }}
      teams={teams}
      projects={project ? [project] : []}
      directions={directions}
      projectScope={{
        chooseTeamAgain,
        onTeamChange: () => {
          setChooseTeamAgain(false);
          mutation.reset();
        },
      }}
      busy={mutation.isPending}
      offline={offline}
      error={error}
      close={onClose}
      save={save}
    />
  );
}
