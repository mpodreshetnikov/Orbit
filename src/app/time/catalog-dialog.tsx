"use client";

import React, { useState, type FormEvent } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { TimeCatalogAction } from "@/hooks/use-time-catalog";
import { useCatalogTrashPreview } from "@/hooks/use-time-trash";

export type CatalogItem = {
  id: string;
  revision: number;
  name: string;
  deletedAt: string | null;
} & (
  | { kind: "project"; number: number; status: string; color: number; icon: string | null }
  | {
      kind: "direction";
      projectId: string;
      parentId: string | null;
      closed: boolean;
      color: number;
    }
  | {
      kind: "goal";
      projectId: string;
      weekStart: string;
      completed: boolean;
      completedAt?: string | null;
      periodClosed?: boolean;
    }
);

export type CatalogDialogState =
  | { type: "createProject" }
  | { type: "createDirection"; projectId: string }
  | { type: "createGoal"; projectId: string; weekStart: string }
  | { type: "edit"; item: CatalogItem }
  | { type: "move"; item: Extract<CatalogItem, { kind: "direction" }> }
  | { type: "trash"; item: CatalogItem };

type Choice = { id: string; name: string };
type ParentChoice = Choice & { projectId: string };
const selectClass = "h-10 w-full min-w-0 rounded-md border bg-background px-2 font-normal";

export function mondayFor(date: string, offset = 0) {
  const day = new Date(`${date}T00:00:00Z`);
  day.setUTCDate(day.getUTCDate() - ((day.getUTCDay() + 6) % 7) + offset);
  return day.toISOString().slice(0, 10);
}

export function CatalogDialog({
  state,
  workspaceId,
  teams,
  projects,
  parents,
  busy,
  error,
  close,
  save,
}: {
  state: CatalogDialogState;
  workspaceId: string;
  teams: Choice[];
  projects: Choice[];
  parents: ParentChoice[];
  busy: boolean;
  error: string | null;
  close: () => void;
  save: (action: TimeCatalogAction) => Promise<boolean>;
}) {
  const t = useTranslations("time.catalog");
  const common = useTranslations("common");
  const trash = useTranslations("time.trash");
  const item = "item" in state ? state.item : null;
  const startingProject =
    "projectId" in state ? state.projectId : item && "projectId" in item ? item.projectId : "";
  const [projectId, setProjectId] = useState(
    state.type === "move" && !projects.some((project) => project.id === startingProject)
      ? (projects[0]?.id ?? "")
      : startingProject,
  );
  const [invalidWeek, setInvalidWeek] = useState(false);
  const [parent, setParent] = useState(
    state.type === "move" &&
      parents.some((choice) => choice.projectId === projectId && choice.id === state.item.parentId)
      ? (state.item.parentId ?? "")
      : "",
  );
  const isGoal = state.type === "createGoal" || item?.kind === "goal";
  const nameLabel = isGoal
    ? "goalTitle"
    : state.type === "createProject" || item?.kind === "project"
      ? "projectName"
      : "directionName";
  const title = {
    createProject: "newProject",
    createDirection: "newDirection",
    createGoal: "newGoal",
    edit: "edit",
    move: "move",
    trash: "trashAction",
  }[state.type];
  const titleText = t(title);
  const editing = state.type === "edit";
  const creating = state.type.startsWith("create");
  const confirming = state.type === "trash";
  const section = confirming && state.item.kind !== "goal";
  const preview = useCatalogTrashPreview(workspaceId, section ? state.item : undefined);
  const [keepTasks, setKeepTasks] = useState(false);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const value = (key: string) => String(fields.get(key) ?? "").trim();
    const weekStart = value("week");
    if (weekStart && mondayFor(weekStart) !== weekStart) {
      setInvalidWeek(true);
      return;
    }
    let action: TimeCatalogAction;
    switch (state.type) {
      case "createProject":
        action = { type: state.type, name: value("name"), teamId: value("team") || undefined };
        break;
      case "createDirection":
        action = {
          type: state.type,
          projectId,
          name: value("name"),
          parentId: parent || undefined,
        };
        break;
      case "createGoal":
        action = { type: state.type, projectId, title: value("name"), weekStart };
        break;
      case "edit": {
        const { id, revision, kind } = state.item;
        if (kind === "goal") {
          action = {
            type: "edit",
            kind,
            id,
            revision,
            patch: { title: value("name"), week_start: weekStart },
          };
        } else {
          const patch = { name: value("name"), color_index: Number(value("color")) };
          action = {
            type: "edit",
            kind,
            id,
            revision,
            patch: kind === "project" ? { ...patch, icon: value("icon") || null } : patch,
          };
        }
        break;
      }
      case "move":
        action = {
          type: "moveDirection",
          id: state.item.id,
          revision: state.item.revision,
          projectId,
          parentId: parent || undefined,
        };
        break;
      default:
        action = {
          type: state.type,
          kind: state.item.kind,
          id: state.item.id,
          revision: state.item.revision,
          ...(section ? { keepTasks } : {}),
        };
    }
    void save(action).then((success) => {
      if (success) close();
    });
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) close();
      }}
    >
      <DialogContent className="w-[calc(100%-2rem)] max-w-md rounded-xl p-5">
        <DialogHeader>
          <DialogTitle>{titleText}</DialogTitle>
          {(item || confirming) && (
            <DialogDescription className="break-words">
              {confirming
                ? t("trashDescription", {
                    name: state.item.name,
                    count: preview.data
                      ? preview.data.directions + preview.data.goals + preview.data.tasks
                      : 0,
                  })
                : item?.name}
            </DialogDescription>
          )}
        </DialogHeader>
        <form className="space-y-4" onSubmit={submit}>
          {section &&
            (preview.isError ? (
              <p role="alert" className="text-sm text-destructive">
                {trash("previewError")}
              </p>
            ) : !preview.data ? (
              <p role="status" className="text-sm text-muted-foreground">
                {common("loading")}
              </p>
            ) : (
              <fieldset disabled={busy} className="space-y-2 text-sm">
                <legend className="pb-2 text-muted-foreground">
                  {trash("impact", preview.data)}
                </legend>
                <Label className="flex items-center gap-2">
                  <input
                    type="radio"
                    name="keep-tasks"
                    checked={!keepTasks}
                    onChange={() => setKeepTasks(false)}
                  />
                  {trash("trashTogether")}
                </Label>
                <Label className="flex items-center gap-2">
                  <input
                    type="radio"
                    name="keep-tasks"
                    checked={keepTasks}
                    onChange={() => setKeepTasks(true)}
                  />
                  {trash("keepTasks")}
                </Label>
                {keepTasks && (
                  <p className="pl-5 text-xs text-muted-foreground">
                    {trash(
                      state.item.kind === "project" ? "keepProjectTasks" : "keepDirectionTasks",
                    )}
                  </p>
                )}
              </fieldset>
            ))}
          {(creating || editing) && (
            <Label className="grid gap-2">
              {t(nameLabel)}
              <Input
                name="name"
                defaultValue={item?.name}
                required
                maxLength={nameLabel === "projectName" ? 200 : undefined}
                pattern={String.raw`.*\S.*`}
                autoFocus
              />
            </Label>
          )}
          {state.type === "createProject" && teams.length > 1 && (
            <Label className="grid gap-2">
              {t("team")}
              <select name="team" className={selectClass}>
                <option value="">{t("defaultTeam")}</option>
                {teams.map((team) => (
                  <option key={team.id} value={team.id}>
                    {team.name}
                  </option>
                ))}
              </select>
            </Label>
          )}
          {state.type === "move" && (
            <Label className="grid gap-2">
              {t("targetProject")}
              <select
                className={selectClass}
                value={projectId}
                onChange={(event) => {
                  setProjectId(event.target.value);
                  setParent("");
                }}
              >
                {projects.map((project) => (
                  <option key={project.id} value={project.id}>
                    {project.name}
                  </option>
                ))}
              </select>
            </Label>
          )}
          {(state.type === "createDirection" || state.type === "move") && (
            <Label className="grid gap-2">
              {t("parentDirection")}
              <select
                className={selectClass}
                value={parent}
                onChange={(event) => setParent(event.target.value)}
              >
                <option value="">{t("noParent")}</option>
                {parents
                  .filter((choice) => choice.projectId === projectId)
                  .map((choice) => (
                    <option key={choice.id} value={choice.id}>
                      {choice.name}
                    </option>
                  ))}
              </select>
            </Label>
          )}
          {isGoal && (creating || editing) && (
            <Label className="grid gap-2">
              {t("weekStart")}
              <Input
                name="week"
                type="date"
                required
                defaultValue={
                  state.type === "createGoal"
                    ? state.weekStart
                    : item?.kind === "goal"
                      ? item.weekStart
                      : undefined
                }
                onChange={() => setInvalidWeek(false)}
              />
            </Label>
          )}
          {editing && item && item.kind !== "goal" && (
            <div className="grid gap-4 sm:grid-cols-2">
              <Label className="grid gap-2">
                {t("color")}
                <select name="color" defaultValue={item.color} className={selectClass}>
                  {(["teal", "blue", "amber", "rose", "indigo"] as const).map((color, index) => (
                    <option key={color} value={index}>
                      {t(color)}
                    </option>
                  ))}
                </select>
              </Label>
              {item.kind === "project" && (
                <Label className="grid gap-2">
                  {t("icon")}
                  <select name="icon" defaultValue={item.icon ?? ""} className={selectClass}>
                    {(["", "home", "briefcase", "heart", "book", "sparkles"] as const).map(
                      (icon) => (
                        <option key={icon} value={icon}>
                          {t(icon || "defaultIcon")}
                        </option>
                      ),
                    )}
                  </select>
                </Label>
              )}
            </div>
          )}
          {(invalidWeek || error) && (
            <p role="alert" className="text-sm text-destructive">
              {invalidWeek ? t("requireMonday") : error}
            </p>
          )}
          <div className="flex flex-wrap justify-end gap-2">
            <Button type="button" variant="outline" disabled={busy} onClick={close}>
              {common("cancel")}
            </Button>
            <Button
              type="submit"
              variant={confirming ? "destructive" : "default"}
              disabled={
                busy ||
                (section && !preview.data) ||
                (state.type === "move" && !projects.some((project) => project.id === projectId))
              }
            >
              {busy ? t("saving") : creating ? t("create") : editing ? common("save") : titleText}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
