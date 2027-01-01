"use client";

import React, {
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ComponentProps,
  type FormEvent,
  type ReactNode,
} from "react";
import { useTranslations } from "next-intl";
import { CircleAlert, Copy, Plus } from "lucide-react";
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
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import type {
  TimeTask,
  TimeTaskAction,
  TimeTaskDetail,
  TimeTaskState,
} from "@/hooks/use-time-tasks";
import { TaskDate } from "./task-date";
import { TaskDescription, type TaskDescriptionDraft } from "./task-description";
import { isClosedTask, localizedState, taskEstimates, type EditableFields } from "./task-views";
import { useTaskCardEditor } from "./use-task-card-editor";

export type TaskChoice = { id: string; name: string };
export type TaskDirection = TaskChoice & { projectId: string };
export type TaskCreateContext = {
  teamId?: string;
  projectId?: string;
  directionId?: string;
  parent?: TimeTask;
};
type SaveAction = (action: TimeTaskAction) => Promise<boolean>;
type TaskCreateAction = Extract<TimeTaskAction, { type: "create" }>;
export type TaskCreateSubmission = TaskCreateAction & {
  fields: NonNullable<TaskCreateAction["fields"]>;
};
const noTaskChoices: readonly TaskChoice[] = [];

function subscribeOnline(onChange: () => void) {
  window.addEventListener("online", onChange);
  window.addEventListener("offline", onChange);
  return () => {
    window.removeEventListener("online", onChange);
    window.removeEventListener("offline", onChange);
  };
}

export function useTaskOffline() {
  return !useSyncExternalStore(
    subscribeOnline,
    () => navigator.onLine,
    () => true,
  );
}

type TaskCardPlacement = {
  teams: TaskChoice[];
  projects: TaskChoice[];
  directions: TaskDirection[];
  delegates: TaskChoice[];
  teamMembers?: {
    teamId: string;
    people: TaskChoice[];
    delegates: TaskChoice[];
    estimateUnit?: string;
  }[];
};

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
  projectScope,
  projectTeams,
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
  projectScope?: { chooseTeamAgain: boolean; onTeamChange: () => void };
  projectTeams?: {
    links: readonly { project_id: string; team_id: string }[];
    chooseTeamAgain: boolean;
    onTeamChange: () => void;
  };
  busy: boolean;
  offline: boolean;
  error: string | null;
  close: () => void;
  save: (action: TaskCreateSubmission) => Promise<boolean>;
}) {
  const t = useTranslations("time.task");
  const common = useTranslations("common");
  const [requestId] = useState(() => crypto.randomUUID());
  const [projectId, setProjectId] = useState(initial.projectId ?? "");
  const [directionId, setDirectionId] = useState(initial.directionId ?? "");
  const [selectedTeam, setTeamId] = useState(
    initial.teamId ?? (projectScope ? undefined : (teams[0]?.id ?? "")),
  );
  const fixedProject = Boolean(projectScope);
  const placementProject = initial.parent?.project_id ?? projectId;
  const teamChoices =
    placementProject && projectTeams
      ? teams.filter((team) =>
          projectTeams.links.some(
            (link) => link.project_id === placementProject && link.team_id === team.id,
          ),
        )
      : teams;
  const scopedTeam = fixedProject || Boolean(placementProject && projectTeams);
  const chooseTeamAgain = projectScope?.chooseTeamAgain || projectTeams?.chooseTeamAgain;
  const defaultTeam = !scopedTeam || teamChoices.length === 1 ? teamChoices[0]?.id : undefined;
  const preferredTeam = selectedTeam ?? defaultTeam ?? "";
  const teamId =
    scopedTeam && (chooseTeamAgain || !teamChoices.some((team) => team.id === preferredTeam))
      ? ""
      : preferredTeam;
  const locked = Boolean(initial.parent);
  const canCreate = teamChoices.some((team) => team.id === teamId);
  const availableProject = projects.some((project) => project.id === projectId);
  const availableDirection = directions.some(
    (direction) => direction.id === directionId && direction.projectId === projectId,
  );
  const invalidProject = !locked && (Boolean(projectId) || fixedProject) && !availableProject;
  const invalidDirection = !locked && Boolean(directionId) && !availableDirection;

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const title = String(new FormData(event.currentTarget).get("title") ?? "").trim();
    if (!title || !canCreate || invalidProject || invalidDirection || busy || offline) return;
    const fields = initial.parent
      ? { parent_task_id: initial.parent.id }
      : {
          project_id: availableProject ? projectId : null,
          direction_id: availableProject && availableDirection ? directionId : null,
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
      <DialogContent
        {...(!initial.parent && { "aria-describedby": undefined })}
        className="max-h-[90dvh] w-[calc(100%-2rem)] overflow-y-auto rounded-xl p-5"
      >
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
            disabled={locked || busy || (scopedTeam && teamChoices.length < 2 && Boolean(teamId))}
            onChange={(event) => {
              setTeamId(event.target.value);
              (projectScope?.onTeamChange ?? projectTeams?.onTeamChange)?.();
            }}
          >
            {scopedTeam && !teamId && (
              <option value="" disabled>
                {t("chooseTeam")}
              </option>
            )}
            {teamChoices.map((team) => (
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
                disabled={busy || fixedProject}
                onChange={(event) => {
                  const id = event.target.value;
                  if (
                    projectTeams &&
                    id &&
                    !projectTeams.links.some(
                      (link) => link.project_id === id && link.team_id === teamId,
                    )
                  )
                    setTeamId(undefined);
                  setProjectId(id);
                  setDirectionId("");
                  projectTeams?.onTeamChange();
                }}
              >
                {!fixedProject && <option value="">{t("noProject")}</option>}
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
  newSibling,
  placement,
  descriptionDrafts,
  statusDisabled,
  statusFeedback,
  blockers = [],
  save,
  resetError,
  onStatusChange,
  taskFeatures,
  planningPanel,
  trackingPanel,
  initialEdit = false,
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
  createSubtask?: (context?: TaskCreateContext) => void;
  newSibling?: (context?: TaskCreateContext) => void;
  placement?: TaskCardPlacement;
  descriptionDrafts?: Map<string, TaskDescriptionDraft>;
  statusDisabled?: boolean;
  statusFeedback?: ReactNode;
  blockers?: { id: string; label: string }[];
  save: SaveAction;
  resetError: () => void;
  onStatusChange?: (stateId: string) => void;
  taskFeatures?: ReactNode;
  planningPanel?: ReactNode;
  trackingPanel?: ReactNode;
  initialEdit?: boolean;
}) {
  const t = useTranslations("time.task");
  const editorText = useTranslations("time.taskEditor");
  const common = useTranslations("common");
  const [copied, setCopied] = useState(false);
  const closed = useRef(false);
  const canSave = canWrite && !busy && !offline;
  const teamId = detail.team_id ?? task.team_id;
  const projectId = detail.project_id === undefined ? task.project_id : detail.project_id;
  const directionId = detail.direction_id === undefined ? task.direction_id : detail.direction_id;
  const delegateId =
    detail.delegate_member_id === undefined ? task.delegate_member_id : detail.delegate_member_id;
  const parentId =
    detail.parent_task_id === undefined ? task.parent_task_id : detail.parent_task_id;
  const latestRevision = Math.max(task.revision, detail.revision);
  const control = useTaskCardEditor({
    detail,
    placement: {
      team_id: teamId,
      project_id: projectId ?? "",
      direction_id: directionId ?? "",
      delegate_member_id: delegateId ?? "",
    },
    latestRevision,
    canSave,
    canFlush: canWrite && !offline,
    save,
    resetError,
    descriptionDrafts,
  });
  const startedEditing = useRef(false);
  const startEditing = control.start;
  useEffect(() => {
    if (!initialEdit || !canSave || startedEditing.current) return;
    startedEditing.current = true;
    startEditing();
  }, [initialEdit, canSave, startEditing]);
  const { editor, stale, saving, changeField, changePlacement } = control;
  const editablePlacement = Boolean(placement && !parentId);
  const selectedTeam = editor?.placement.team_id ?? teamId;
  const selectedProject = editor?.placement.project_id ?? projectId ?? "";
  const selectedDirection = editor?.placement.direction_id ?? directionId ?? "";
  const selectedDelegate = editor?.placement.delegate_member_id ?? delegateId ?? "";
  const projectAvailable = placement?.projects.some((project) => project.id === selectedProject);
  const belongsToProject = (direction: TaskDirection) => direction.projectId === selectedProject;
  const directionAvailable = placement?.directions.some(
    (direction) => direction.id === selectedDirection && belongsToProject(direction),
  );
  function teamRoster(id: string) {
    const settings = placement?.teamMembers?.find((team) => team.teamId === id);
    const currentTeam = id === teamId;
    return {
      assignees: settings?.people ?? (currentTeam ? people : noTaskChoices),
      delegates:
        settings?.delegates ?? (currentTeam && placement ? placement.delegates : noTaskChoices),
      estimateUnit: settings?.estimateUnit ?? unit,
    };
  }
  const { assignees, delegates, estimateUnit: editUnit } = teamRoster(selectedTeam);
  const estimateOptions = taskEstimates[editUnit as keyof typeof taskEstimates];
  const moveChanges = Boolean(
    editor &&
    (editor.baselinePlacement.team_id !== selectedTeam ||
      editor.baselinePlacement.project_id !== selectedProject ||
      editor.baselinePlacement.direction_id !== selectedDirection),
  );
  const invalidPlacement =
    Boolean(moveChanges && parentId) ||
    (moveChanges &&
      (!placement?.teams.some((item) => item.id === selectedTeam) ||
        Boolean(selectedProject && !projectAvailable) ||
        Boolean(selectedDirection && !directionAvailable)));
  const invalidDelegate = Boolean(
    editor &&
    selectedDelegate &&
    editor.baselinePlacement.delegate_member_id !== selectedDelegate &&
    !delegates.some((person) => person.id === selectedDelegate),
  );
  const invalidAssignee = Boolean(
    editor &&
    editor.fields.assignee_member_id &&
    editor.fields.assignee_member_id !== (editor.baseline.assignee_member_id ?? "") &&
    !assignees.some((person) => person.id === editor.fields.assignee_member_id),
  );
  const canSubmit = canSave && !saving && !invalidPlacement && !invalidDelegate && !invalidAssignee;
  const assignment = people.find((person) => person.id === detail.assignee_member_id);
  const delegate = placement?.delegates.find((person) => person.id === delegateId);
  const availableEstimates = taskEstimates[unit as keyof typeof taskEstimates];
  const statusLabel = (state: TimeTaskState) =>
    localizedState(state, (key) => t(`workflow.${key}`));
  const closedSubtasks = subtasks.filter(
    ({ task }) =>
      task.completed_at ||
      task.canceled_at ||
      isClosedTask(states.find((s) => s.id === task.state_id)),
  ).length;

  function changeTeam(id: string, fields: EditableFields) {
    const destination = teamRoster(id);
    const assignee = fields.assignee_member_id;
    changePlacement(
      {
        team_id: id,
        delegate_member_id: destination.delegates.some((person) => person.id === selectedDelegate)
          ? selectedDelegate
          : "",
      },
      {
        assignee_member_id: destination.assignees.some((person) => person.id === assignee)
          ? assignee
          : "",
        estimate: destination.estimateUnit === editUnit ? fields.estimate : "",
      },
    );
  }

  function saveEdit(next?: "sibling" | "subtask") {
    if (!canSubmit) return;
    const context = {
      teamId: selectedTeam,
      projectId: selectedProject || undefined,
      directionId: selectedDirection || undefined,
    };
    void control.submit().then((success) => {
      if (!success || closed.current) return;
      if (next === "sibling") newSibling?.(context);
      if (next === "subtask") createSubtask?.(context);
    });
  }

  return (
    <Sheet
      open
      onOpenChange={() => {
        closed.current = true;
        control.flush();
        close();
      }}
    >
      <SheetContent
        side="right"
        className="grid h-dvh w-full auto-rows-max grid-cols-1 content-start gap-4 overflow-y-auto px-4 sm:max-w-xl sm:px-6"
        onEscapeKeyDown={(event) => {
          if (editor && !saving) {
            event.preventDefault();
            control.cancel();
          }
        }}
      >
        <SheetHeader className="pr-6 text-left">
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
          <SheetTitle className="break-words text-xl leading-snug">{detail.title}</SheetTitle>
          <SheetDescription className="break-words">
            {[team, project, direction].filter(Boolean).join(" · ")}
          </SheetDescription>
        </SheetHeader>
        {statusFeedback}
        <TaskSelect
          label={t("status")}
          value={detail.state_id}
          disabled={
            !canSave ||
            statusDisabled ||
            Boolean(editor) ||
            latestRevision !== detail.revision ||
            states.some((state) => state.id === detail.state_id && state.is_duplicate_state)
          }
          onChange={(event) => {
            if (onStatusChange) {
              onStatusChange(event.target.value);
              return;
            }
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
        {blockers.length > 0 && (
          <div className="-mt-1 flex min-w-0 items-start gap-1.5 text-sm text-destructive">
            <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
            <div className="min-w-0">
              <p className="font-medium">{t("relation.blockedBy")}</p>
              <ul className="grid gap-1">
                {blockers.map((blocker) => (
                  <li key={blocker.id}>
                    <button
                      type="button"
                      className="break-words text-left underline underline-offset-2"
                      onClick={() => selectTask(blocker.id)}
                    >
                      {blocker.label}
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        )}
        {stale && (
          <div role="alert" className="space-y-2 rounded-md border p-3 text-sm">
            <p>{t("stale")}</p>
            <p className="break-words font-medium">{detail.title}</p>
            <div className="max-h-32 overflow-auto text-muted-foreground">
              {latestRevision !== detail.revision ? (
                common("loading")
              ) : detail.description ? (
                <TaskDescription value={detail.description} />
              ) : (
                editorText("emptyDescription")
              )}
            </div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={latestRevision !== detail.revision || Boolean(saving)}
              onClick={control.rebase}
            >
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
          <form
            onSubmit={(event) => {
              event.preventDefault();
              saveEdit();
            }}
          >
            <fieldset className="min-w-0 space-y-4" disabled={saving === "fields"}>
              <Label className="grid gap-1.5">
                {t("title")}
                <Input
                  required
                  autoFocus
                  maxLength={500}
                  pattern={String.raw`.*\S.*`}
                  value={editor.fields.title}
                  onChange={(event) => changeField("title", event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
                    event.preventDefault();
                    if (!event.repeat && event.currentTarget.form!.reportValidity()) {
                      saveEdit(event.shiftKey ? "subtask" : "sibling");
                    }
                  }}
                />
              </Label>
              <Label className="grid gap-1.5">
                {t("description")}
                <Textarea
                  rows={5}
                  maxLength={65_536}
                  value={editor.fields.description}
                  onChange={(event) => changeField("description", event.target.value)}
                />
              </Label>
              {!stale && (
                <p className="text-xs text-muted-foreground" role="status">
                  {editorText(
                    saving === "description"
                      ? "savingDescription"
                      : editor.paused && control.dirtyDescription
                        ? "descriptionNeedsSave"
                        : "descriptionAutosave",
                  )}
                </p>
              )}
              <div className="grid gap-3 sm:grid-cols-2">
                <Label className="grid gap-1.5">
                  {t("dueDate")}
                  <Input
                    type="date"
                    value={editor.fields.due_date}
                    onChange={(event) => changeField("due_date", event.target.value)}
                  />
                </Label>
                <TaskSelect
                  label={t("priority")}
                  value={editor.fields.priority}
                  onChange={(event) => changeField("priority", event.target.value)}
                >
                  {[0, 1, 2, 3, 4].map((priority) => (
                    <option value={priority} key={priority}>
                      {t(`priorities.p${priority}`)}
                    </option>
                  ))}
                </TaskSelect>
                {estimateOptions ? (
                  <TaskSelect
                    label={t("estimate")}
                    value={editor.fields.estimate}
                    onChange={(event) => changeField("estimate", event.target.value)}
                  >
                    <option value="">{t("none")}</option>
                    {estimateOptions.map(([value, name]) => (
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
                      value={editor.fields.estimate}
                      onChange={(event) => changeField("estimate", event.target.value)}
                    />
                  </Label>
                )}
                <TaskSelect
                  label={t("assignee")}
                  value={editor.fields.assignee_member_id}
                  onChange={(event) => changeField("assignee_member_id", event.target.value)}
                >
                  <option value="">{t("unassigned")}</option>
                  {editor.fields.assignee_member_id &&
                    !assignees.some((person) => person.id === editor.fields.assignee_member_id) && (
                      <option value={editor.fields.assignee_member_id} disabled>
                        {t("unavailableMember")}
                      </option>
                    )}
                  {assignees.map((person) => (
                    <option value={person.id} key={person.id}>
                      {person.name}
                    </option>
                  ))}
                </TaskSelect>
                {placement && (
                  <TaskSelect
                    label={editorText("delegate")}
                    value={selectedDelegate}
                    onChange={(event) =>
                      changePlacement({ delegate_member_id: event.target.value })
                    }
                  >
                    <option value="">{t("none")}</option>
                    {selectedDelegate &&
                      !delegates.some((person) => person.id === selectedDelegate) && (
                        <option value={selectedDelegate} disabled>
                          {t("unavailableMember")}
                        </option>
                      )}
                    {delegates.map((person) => (
                      <option value={person.id} key={person.id}>
                        {person.name}
                      </option>
                    ))}
                  </TaskSelect>
                )}
                {editablePlacement && placement && (
                  <>
                    <TaskSelect
                      label={t("team")}
                      value={selectedTeam}
                      onChange={(event) => changeTeam(event.target.value, editor.fields)}
                    >
                      {placement.teams.map((choice) => (
                        <option value={choice.id} key={choice.id}>
                          {choice.name}
                        </option>
                      ))}
                    </TaskSelect>
                    <TaskSelect
                      label={t("project")}
                      value={selectedProject}
                      onChange={(event) =>
                        changePlacement({ project_id: event.target.value, direction_id: "" })
                      }
                    >
                      <option value="">{t("noProject")}</option>
                      {selectedProject && !projectAvailable && (
                        <option value={selectedProject} disabled>
                          {t("unavailableProject")}
                        </option>
                      )}
                      {placement.projects.map((choice) => (
                        <option value={choice.id} key={choice.id}>
                          {choice.name}
                        </option>
                      ))}
                    </TaskSelect>
                    <TaskSelect
                      label={t("direction")}
                      value={selectedDirection}
                      disabled={!projectAvailable}
                      onChange={(event) => changePlacement({ direction_id: event.target.value })}
                    >
                      <option value="">{t("noDirection")}</option>
                      {selectedDirection && !directionAvailable && (
                        <option value={selectedDirection} disabled>
                          {t("unavailableDirection")}
                        </option>
                      )}
                      {placement.directions.filter(belongsToProject).map((choice) => (
                        <option value={choice.id} key={choice.id}>
                          {choice.name}
                        </option>
                      ))}
                    </TaskSelect>
                  </>
                )}
              </div>
              <div className="flex justify-end gap-2">
                <Button
                  type="button"
                  variant="outline"
                  disabled={busy || Boolean(saving)}
                  onClick={control.cancel}
                >
                  {common("cancel")}
                </Button>
                <Button type="submit" disabled={!canSubmit || stale}>
                  {saving === "fields" ? t("saving") : common("save")}
                </Button>
              </div>
            </fieldset>
          </form>
        ) : (
          <>
            {detail.description && <TaskDescription value={detail.description} />}
            {planningPanel}
            {trackingPanel}
            <dl className="grid grid-cols-2 gap-3 rounded-lg bg-muted/40 p-3 text-sm">
              <div>
                <dt className="text-muted-foreground">{t("dueDate")}</dt>
                <dd>{detail.due_date ? <TaskDate date={detail.due_date} /> : t("none")}</dd>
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
              {placement && (
                <div>
                  <dt className="text-muted-foreground">{editorText("delegate")}</dt>
                  <dd className="break-words">
                    {delegate?.name ?? t(delegateId ? "unavailableMember" : "none")}
                  </dd>
                </div>
              )}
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
                <Button variant="outline" disabled={!canSave} onClick={control.start}>
                  {control.hasRetainedDraft ? editorText("resumeDraft") : t("edit")}
                </Button>
              )}
              {canWrite && createSubtask && (
                <Button variant="outline" disabled={!canSave} onClick={() => createSubtask()}>
                  <Plus aria-hidden />
                  {t("newSubtask")}
                </Button>
              )}
            </div>
            {!!subtasks.length && (
              <section className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="font-medium">{t("subtasks")}</h3>
                  <span className="text-sm tabular-nums text-muted-foreground">
                    {editorText("subtasksClosed", {
                      closed: closedSubtasks,
                      total: subtasks.length,
                    })}
                  </span>
                </div>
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
            {taskFeatures}
          </>
        )}
      </SheetContent>
    </Sheet>
  );
}
