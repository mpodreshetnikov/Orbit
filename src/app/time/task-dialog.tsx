"use client";

import React, { useState, type ComponentProps, type FormEvent } from "react";
import { useTranslations } from "next-intl";
import { Copy, Plus } from "lucide-react";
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
import { Textarea } from "@/components/ui/textarea";
import type {
  TimeTask,
  TimeTaskAction,
  TimeTaskDetail,
  TimeTaskState,
} from "@/hooks/use-time-tasks";
import {
  editableFields,
  editedFields,
  localizedState,
  taskEstimates,
  taskFieldPatch,
  type EditableFields,
} from "./task-views";

export type TaskChoice = { id: string; name: string };
export type TaskDirection = TaskChoice & { projectId: string };
export type TaskCreateContext = {
  teamId?: string;
  projectId?: string;
  directionId?: string;
  parent?: TimeTask;
};
type SaveAction = (action: TimeTaskAction) => Promise<boolean>;

export function TaskSelect({
  label,
  children,
  ...props
}: ComponentProps<"select"> & { label: string }) {
  return (
    <Label className="grid min-w-0 content-start gap-1.5">
      {label}
      <select
        className="h-10 w-full min-w-0 rounded-md border bg-background px-2 font-normal"
        {...props}
      >
        {children}
      </select>
    </Label>
  );
}

export function TaskCreateDialog({
  initial,
  teams,
  projects,
  directions,
  busy,
  offline,
  error,
  close,
  save,
}: {
  initial: TaskCreateContext;
  teams: TaskChoice[];
  projects: TaskChoice[];
  directions: TaskDirection[];
  busy: boolean;
  offline: boolean;
  error: string | null;
  close: () => void;
  save: SaveAction;
}) {
  const t = useTranslations("time.task");
  const common = useTranslations("common");
  const [requestId] = useState(() => crypto.randomUUID());
  const [projectId, setProjectId] = useState(initial.projectId ?? "");
  const [directionId, setDirectionId] = useState(initial.directionId ?? "");
  const [teamId, setTeamId] = useState(initial.teamId ?? teams[0]?.id ?? "");
  const locked = Boolean(initial.parent);
  const canCreate = teams.some((team) => team.id === teamId);
  const availableProject = projects.some((project) => project.id === projectId);
  const invalidProject = !locked && Boolean(projectId) && !availableProject;
  const invalidDirection =
    !locked &&
    Boolean(directionId) &&
    !directions.some(
      (direction) => direction.id === directionId && direction.projectId === projectId,
    );

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const title = String(new FormData(event.currentTarget).get("title") ?? "").trim();
    if (!title || !canCreate || invalidProject || invalidDirection || busy || offline) return;
    const fields = initial.parent
      ? { parent_task_id: initial.parent.id }
      : {
          project_id: availableProject ? projectId : null,
          direction_id:
            availableProject &&
            directions.some(
              (direction) => direction.id === directionId && direction.projectId === projectId,
            )
              ? directionId
              : null,
        };
    void save({ type: "create", title, teamId, requestId, fields }).then((success) => {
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
      <DialogContent className="max-h-[90dvh] w-[calc(100%-2rem)] overflow-y-auto rounded-xl p-5">
        <DialogHeader>
          <DialogTitle>{t(locked ? "newSubtask" : "newTask")}</DialogTitle>
          {initial.parent && (
            <DialogDescription className="break-words">{initial.parent.title}</DialogDescription>
          )}
        </DialogHeader>
        <form className="space-y-4" onSubmit={submit}>
          <Label className="grid gap-1.5">
            {t("title")}
            <Input name="title" maxLength={500} required pattern={String.raw`.*\S.*`} autoFocus />
          </Label>
          <TaskSelect
            label={t("team")}
            value={teamId}
            disabled={locked || busy}
            onChange={(event) => setTeamId(event.target.value)}
          >
            {teams.map((team) => (
              <option value={team.id} key={team.id}>
                {team.name}
              </option>
            ))}
          </TaskSelect>
          {!locked && (
            <div className="grid gap-3 sm:grid-cols-2">
              <TaskSelect
                label={t("project")}
                value={projectId}
                disabled={busy}
                onChange={(event) => {
                  setProjectId(event.target.value);
                  setDirectionId("");
                }}
              >
                <option value="">{t("noProject")}</option>
                {invalidProject && (
                  <option value={projectId} disabled>
                    {t("unavailableProject")}
                  </option>
                )}
                {projects.map((project) => (
                  <option value={project.id} key={project.id}>
                    {project.name}
                  </option>
                ))}
              </TaskSelect>
              <TaskSelect
                label={t("direction")}
                value={directionId}
                disabled={busy || !availableProject}
                onChange={(event) => setDirectionId(event.target.value)}
              >
                <option value="">{t("noDirection")}</option>
                {invalidDirection && (
                  <option value={directionId} disabled>
                    {t("unavailableDirection")}
                  </option>
                )}
                {directions
                  .filter((direction) => direction.projectId === projectId)
                  .map((direction) => (
                    <option value={direction.id} key={direction.id}>
                      {direction.name}
                    </option>
                  ))}
              </TaskSelect>
            </div>
          )}
          {(error || offline) && (
            <p role="alert" className="text-sm text-destructive">
              {offline ? t("offline") : error}
            </p>
          )}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" disabled={busy} onClick={close}>
              {common("cancel")}
            </Button>
            <Button
              type="submit"
              disabled={busy || offline || !canCreate || invalidProject || invalidDirection}
            >
              {t(busy ? "saving" : "create")}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function TaskCard({
  task,
  detail,
  identifier,
  team,
  project,
  direction,
  unit,
  states,
  people,
  subtasks,
  parent,
  canWrite,
  busy,
  offline,
  error,
  close,
  selectTask,
  createSubtask,
  save,
  resetError,
}: {
  task: TimeTask;
  detail: TimeTaskDetail;
  identifier: string;
  team: string;
  project: string;
  direction?: string;
  unit: string;
  states: TimeTaskState[];
  people: TaskChoice[];
  subtasks: { task: TimeTask; identifier: string }[];
  parent?: { task: TimeTask; identifier: string };
  canWrite: boolean;
  busy: boolean;
  offline: boolean;
  error: string | null;
  close: () => void;
  selectTask: (id: string) => void;
  createSubtask?: () => void;
  save: SaveAction;
  resetError: () => void;
}) {
  const t = useTranslations("time.task");
  const common = useTranslations("common");
  const [editor, setEditor] = useState<{ baseline: TimeTaskDetail; draft: EditableFields }>();
  const [copied, setCopied] = useState(false);
  const stale = Boolean(editor && editor.baseline.revision !== detail.revision);
  const canSave = canWrite && !busy && !offline;
  const assignment = people.find((person) => person.id === detail.assignee_member_id);
  const availableEstimates = taskEstimates[unit as keyof typeof taskEstimates];
  const statusLabel = (state: TimeTaskState) =>
    localizedState(state, (key) => t(`workflow.${key}`));

  function editField(key: keyof EditableFields, value: string) {
    setEditor((current) => current && { ...current, draft: { ...current.draft, [key]: value } });
  }

  function saveEdit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editor || !canSave || stale || !editor.draft.title.trim()) return;
    const patch = taskFieldPatch(editor.baseline, editor.draft);
    if (!Object.keys(patch).length) {
      setEditor(undefined);
      return;
    }
    void save({ type: "update", id: detail.id, revision: editor.baseline.revision, patch }).then(
      (success) => {
        if (success) setEditor(undefined);
      },
    );
  }

  function rebaseDraft() {
    setEditor(
      (current) =>
        current && {
          baseline: detail,
          draft: {
            ...editableFields(detail),
            ...editedFields(editableFields(current.baseline), current.draft),
          },
        },
    );
    resetError();
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) close();
      }}
    >
      <DialogContent className="max-h-[100dvh] max-w-xl content-start overflow-y-auto max-sm:h-dvh max-sm:border-none sm:max-h-[90dvh]">
        <DialogHeader className="pr-6 text-left">
          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            <span className="min-w-0 break-all font-mono">{identifier}</span>
            <Button
              size="icon"
              variant="ghost"
              className="size-8"
              aria-label={t("copyIdentifier")}
              onClick={() => {
                const clipboard = navigator.clipboard;
                if (clipboard) {
                  void clipboard
                    .writeText(identifier)
                    .then(() => setCopied(true))
                    .catch(() => setCopied(false));
                }
              }}
            >
              <Copy aria-hidden />
            </Button>
            {copied && <span role="status">{t("copied")}</span>}
          </div>
          <DialogTitle className="break-words text-xl leading-snug">{detail.title}</DialogTitle>
          <DialogDescription className="break-words">
            {[team, project, direction].filter(Boolean).join(" · ")}
          </DialogDescription>
        </DialogHeader>
        <TaskSelect
          label={t("status")}
          value={detail.state_id}
          disabled={!canSave || Boolean(editor)}
          onChange={(event) => {
            void save({
              type: "update",
              id: detail.id,
              revision: detail.revision,
              patch: { state_id: event.target.value },
            });
          }}
        >
          {states.map((state) => (
            <option value={state.id} key={state.id}>
              {statusLabel(state)}
            </option>
          ))}
        </TaskSelect>
        {stale && (
          <div role="alert" className="space-y-2 rounded-md border p-3 text-sm">
            <p>{t("stale")}</p>
            <p className="break-words font-medium">{detail.title}</p>
            {detail.description && (
              <p className="max-h-24 overflow-auto whitespace-pre-wrap break-words text-muted-foreground">
                {detail.description}
              </p>
            )}
            <Button type="button" variant="outline" size="sm" onClick={rebaseDraft}>
              {t("keepDraft")}
            </Button>
          </div>
        )}
        {((error && !stale) || offline) && (
          <p role="alert" className="text-sm text-destructive">
            {offline ? t("offline") : error}
          </p>
        )}
        {editor ? (
          <form className="space-y-4" onSubmit={saveEdit}>
            <Label className="grid gap-1.5">
              {t("title")}
              <Input
                required
                maxLength={500}
                pattern={String.raw`.*\S.*`}
                value={editor.draft.title}
                onChange={(event) => editField("title", event.target.value)}
              />
            </Label>
            <Label className="grid gap-1.5">
              {t("description")}
              <Textarea
                rows={5}
                maxLength={65_536}
                value={editor.draft.description}
                onChange={(event) => editField("description", event.target.value)}
              />
            </Label>
            <div className="grid gap-3 sm:grid-cols-2">
              <Label className="grid gap-1.5">
                {t("dueDate")}
                <Input
                  type="date"
                  value={editor.draft.due_date}
                  onChange={(event) => editField("due_date", event.target.value)}
                />
              </Label>
              <TaskSelect
                label={t("priority")}
                value={editor.draft.priority}
                onChange={(event) => editField("priority", event.target.value)}
              >
                {[0, 1, 2, 3, 4].map((priority) => (
                  <option value={priority} key={priority}>
                    {t(`priorities.p${priority}`)}
                  </option>
                ))}
              </TaskSelect>
              {availableEstimates ? (
                <TaskSelect
                  label={t("estimate")}
                  value={editor.draft.estimate}
                  onChange={(event) => editField("estimate", event.target.value)}
                >
                  <option value="">{t("none")}</option>
                  {availableEstimates.map(([value, name]) => (
                    <option key={value} value={value}>
                      {name}
                    </option>
                  ))}
                </TaskSelect>
              ) : (
                <Label className="grid gap-1.5">
                  {t("estimate")}
                  <Input
                    type="number"
                    min={1}
                    max={14_400}
                    step={1}
                    value={editor.draft.estimate}
                    onChange={(event) => editField("estimate", event.target.value)}
                  />
                </Label>
              )}
              <TaskSelect
                label={t("assignee")}
                value={editor.draft.assignee_member_id}
                onChange={(event) => editField("assignee_member_id", event.target.value)}
              >
                <option value="">{t("unassigned")}</option>
                {editor.baseline.assignee_member_id &&
                  !people.some((person) => person.id === editor.baseline.assignee_member_id) && (
                    <option value={editor.baseline.assignee_member_id}>
                      {t("unavailableMember")}
                    </option>
                  )}
                {people.map((person) => (
                  <option value={person.id} key={person.id}>
                    {person.name}
                  </option>
                ))}
              </TaskSelect>
            </div>
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                disabled={busy}
                onClick={() => {
                  setEditor(undefined);
                  resetError();
                }}
              >
                {common("cancel")}
              </Button>
              <Button type="submit" disabled={!canSave || stale}>
                {busy ? t("saving") : common("save")}
              </Button>
            </div>
          </form>
        ) : (
          <>
            {detail.description && (
              <p className="whitespace-pre-wrap break-words text-sm">{detail.description}</p>
            )}
            <dl className="grid grid-cols-2 gap-3 rounded-lg bg-muted/40 p-3 text-sm">
              <div>
                <dt className="text-muted-foreground">{t("dueDate")}</dt>
                <dd>{detail.due_date ?? t("none")}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">{t("priority")}</dt>
                <dd>{t(`priorities.p${detail.priority}`)}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">{t("estimate")}</dt>
                <dd>
                  {detail.estimate === null
                    ? t("none")
                    : unit === "minutes"
                      ? t("minutes", { value: detail.estimate })
                      : (availableEstimates?.find(([key]) => key === detail.estimate)?.[1] ??
                        detail.estimate)}
                </dd>
              </div>
              <div>
                <dt className="text-muted-foreground">{t("assignee")}</dt>
                <dd className="break-words">
                  {assignment?.name ??
                    t(detail.assignee_member_id ? "unavailableMember" : "unassigned")}
                </dd>
              </div>
            </dl>
            {parent && (
              <Button
                variant="link"
                className="h-auto whitespace-normal p-0 text-left"
                onClick={() => selectTask(parent.task.id)}
              >
                {t("parentTask", { id: parent.identifier })} · {parent.task.title}
              </Button>
            )}
            <div className="flex flex-wrap gap-2">
              {canWrite && (
                <Button
                  variant="outline"
                  disabled={!canSave}
                  onClick={() => {
                    resetError();
                    setEditor({ baseline: detail, draft: editableFields(detail) });
                  }}
                >
                  {t("edit")}
                </Button>
              )}
              {canWrite && createSubtask && !task.parent_task_id && (
                <Button variant="outline" disabled={!canSave} onClick={createSubtask}>
                  <Plus aria-hidden />
                  {t("newSubtask")}
                </Button>
              )}
            </div>
            {!!subtasks.length && (
              <section className="space-y-2">
                <h3 className="font-medium">{t("subtasks")}</h3>
                <ul className="divide-y rounded-lg border">
                  {subtasks.map((child) => (
                    <li key={child.task.id}>
                      <button
                        type="button"
                        className="w-full break-words px-3 py-2 text-left text-sm hover:bg-muted"
                        onClick={() => selectTask(child.task.id)}
                      >
                        <span className="mr-2 font-mono text-xs text-muted-foreground">
                          {child.identifier}
                        </span>
                        {child.task.title}
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
