"use client";

import React, { useState, useSyncExternalStore } from "react";
import { useLocale, useTranslations } from "next-intl";
import { CheckCircle2, Circle, Plus, Search, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { TimeCatalogError, useTimeCatalog } from "@/hooks/use-time-catalog";
import {
  TimeTaskError,
  useTimeTaskDetail,
  useTimeTaskMutation,
  useTimeTaskReference,
  useTimeTasks,
  type TimeTask,
  type TimeTaskAction,
  type TimeTaskState,
} from "@/hooks/use-time-tasks";
import type { TimeWorkspace } from "@/hooks/use-time-workspace";
import { cn } from "@/lib/utils";
import { TaskCard, TaskCreateDialog, TaskSelect, type TaskCreateContext } from "./task-dialog";
import {
  aliasesByTask,
  availableTaskDirections,
  buildTaskSections,
  isClosedTask,
  localDay,
  localizedState,
  taskGroups,
  taskIdentifier,
  taskSorts,
  taskViews,
  type TaskGroup,
  type TaskSort,
  type TaskView,
} from "./task-views";

type ProjectContext = { id: string; create: boolean; directionId?: string };
const sevenDays = 7 * 24 * 60 * 60 * 1000;

function accessDenied(error: unknown) {
  return (
    (error instanceof TimeTaskError || error instanceof TimeCatalogError) && error.code === "42501"
  );
}

function subscribeOnline(onChange: () => void) {
  window.addEventListener("online", onChange);
  window.addEventListener("offline", onChange);
  return () => {
    window.removeEventListener("online", onChange);
    window.removeEventListener("offline", onChange);
  };
}

export function TimeTasks({
  data,
  projectContext,
}: {
  data: TimeWorkspace;
  projectContext?: ProjectContext;
}) {
  const t = useTranslations("time.task");
  const common = useTranslations("common");
  const locale = useLocale();
  const workspaceId = data.workspace.id;
  const query = useTimeTasks(workspaceId);
  const catalog = useTimeCatalog(workspaceId);
  const mutation = useTimeTaskMutation(workspaceId);
  const offline = !useSyncExternalStore(
    subscribeOnline,
    () => navigator.onLine,
    () => true,
  );
  const [view, setView] = useState<TaskView>("active");
  const [group, setGroup] = useState<TaskGroup>("state");
  const [sort, setSort] = useState<TaskSort>("order");
  const [search, setSearch] = useState("");
  const [teamFilter, setTeamFilter] = useState("");
  const [projectFilter, setProjectFilter] = useState(projectContext?.id ?? "");
  const [directionFilter, setDirectionFilter] = useState(projectContext?.directionId ?? "");
  const [stateFilter, setStateFilter] = useState("");
  const [assigneeFilter, setAssigneeFilter] = useState("");
  const [priorityFilter, setPriorityFilter] = useState("");
  const [lastTeam, setLastTeam] = useState(data.settings.default_team_id ?? "");
  const [selectedId, setSelectedId] = useState<string>();
  const [notice, setNotice] = useState<string>();
  const [closedNotice, setClosedNotice] = useState(false);
  const [create, setCreate] = useState<TaskCreateContext | undefined>(
    projectContext?.create
      ? { projectId: projectContext.id, directionId: projectContext.directionId }
      : undefined,
  );
  const detail = useTimeTaskDetail(workspaceId, selectedId);
  const reference = useTimeTaskReference(workspaceId, search);
  const busy = mutation.isPending;
  const canWrite = data.me.kind === "human" && ["member", "admin", "owner"].includes(data.me.role);

  function selectTask(id?: string) {
    mutation.reset();
    setSelectedId(id);
  }

  async function save(action: TimeTaskAction) {
    try {
      const id = await mutation.mutateAsync(action);
      if (action.type === "create") {
        setLastTeam(action.teamId);
        setNotice(id || undefined);
        if (action.fields?.parent_task_id) setSelectedId(action.fields.parent_task_id);
      } else if (action.patch.state_id) {
        setClosedNotice(
          isClosedTask(query.data?.states.find((state) => state.id === action.patch.state_id)),
        );
      }
      return true;
    } catch {
      return false;
    }
  }

  const badRead = query.isError || catalog.isError;
  if (
    (badRead && (!query.data || !catalog.data)) ||
    accessDenied(query.error) ||
    accessDenied(catalog.error)
  )
    return (
      <div className="space-y-3 rounded-xl border p-5">
        <p role="alert">{t("loadError")}</p>
        <Button
          variant="outline"
          disabled={offline}
          onClick={() => {
            void query.refetch();
            void catalog.refetch();
          }}
        >
          {common("retry")}
        </Button>
      </div>
    );
  if (!query.data || !catalog.data)
    return (
      <p role="status" className="py-10 text-center text-muted-foreground">
        {offline ? t("offline") : common("loading")}
      </p>
    );

  const { tasks, states, identifiers, teams: teamSettings } = query.data;
  const links = data.links;
  const myTeams = new Set(
    links.filter((link) => link.member_id === data.me.id).map((link) => link.team_id),
  );
  const teams = data.teams.filter((team) => myTeams.has(team.id));
  const activeTeams = teams.filter((team) => !team.archived_at);
  const teamById = new Map(teams.map((team) => [team.id, team]));
  const settingsById = new Map(teamSettings.map((team) => [team.id, team]));
  const stateById = new Map(states.map((state) => [state.id, state]));
  const peopleById = new Map(data.members.map((person) => [person.id, person]));
  const projects = catalog.data.projects.filter((project) => !project.deleted_at);
  const projectById = new Map(projects.map((project) => [project.id, project]));
  const directions = catalog.data.directions.filter((direction) => !direction.deleted_at);
  const directionById = new Map(directions.map((direction) => [direction.id, direction]));
  const activeTeamIds = new Set(activeTeams.map((team) => team.id));
  const editableProjects = new Set(
    catalog.data.teams
      .filter((team) => activeTeamIds.has(team.team_id))
      .map((team) => team.project_id),
  );
  const createProjects = projects.filter(
    (project) =>
      editableProjects.has(project.id) && !["completed", "canceled"].includes(project.status),
  );
  const aliases = aliasesByTask(identifiers);
  const shownId = (task: TimeTask) =>
    taskIdentifier(
      task,
      teamById.get(task.team_id)?.key,
      aliases.get(task.id)?.find((item) => item.is_current)?.identifier,
    );
  const stateName = (state: TimeTaskState) => localizedState(state, (key) => t(`workflow.${key}`));
  const teamStates = (teamId: string, current?: string) =>
    states.filter(
      (state) =>
        state.team_id === teamId &&
        (state.type !== "triage" ||
          settingsById.get(teamId)?.triage_enabled ||
          state.id === current),
    );
  const projectName = (id: string | null) =>
    id ? (projectById.get(id)?.name ?? t("unavailableProject")) : t("noProject");
  const directionName = (id: string | null) =>
    id ? (directionById.get(id)?.name ?? t("unavailableDirection")) : t("noDirection");
  const assigneeName = (id: string | null) =>
    id ? (peopleById.get(id)?.display_name ?? t("unavailableMember")) : t("unassigned");
  const today = localDay(new Date(), data.settings.time_zone ?? data.workspace.time_zone);
  const recent = Date.now() - sevenDays;
  const error =
    mutation.error instanceof TimeTaskError && mutation.error.code === "PT409"
      ? t("stale")
      : mutation.isError
        ? t("saveError")
        : null;

  const sections = buildTaskSections(
    tasks,
    {
      view,
      group,
      sort,
      search,
      teamId: teamFilter,
      projectId: projectFilter,
      directionId: directionFilter,
      stateId: stateFilter,
      assigneeId: assigneeFilter,
      priority: priorityFilter,
      referenceId: reference.data,
      memberId: data.me.id,
      today,
      recent,
      locale,
    },
    {
      states: stateById,
      aliases,
      identifier: shownId,
      stateName,
      projectName,
      directionName,
      assigneeName,
      unknownState: t("unknownStatus"),
    },
  );
  const selected = tasks.find((task) => task.id === selectedId);
  const parent = selected && tasks.find((task) => task.id === selected.parent_task_id);
  const projectScope = projectFilter && projectById.get(projectFilter);

  function clearProject() {
    setProjectFilter("");
    setDirectionFilter("");
  }

  function openCreate(initial: TaskCreateContext) {
    mutation.reset();
    setCreate(initial);
  }

  function teamForCreate(initial: TaskCreateContext) {
    if (initial.teamId) return initial.teamId;
    const linked = new Set(
      catalog.data?.teams
        .filter((team) => team.project_id === initial.projectId)
        .map((team) => team.team_id),
    );
    const available = activeTeams.filter((team) => linked.has(team.id));
    return (
      (available.find((team) => team.id === teamFilter || team.id === lastTeam) ?? available[0])
        ?.id ||
      (
        activeTeams.find((team) => team.id === teamFilter) ??
        activeTeams.find((team) => team.id === lastTeam) ??
        activeTeams[0]
      )?.id
    );
  }

  function renderTask(task: TimeTask) {
    const state = stateById.get(task.state_id);
    const closed = isClosedTask(state);
    const next = teamStates(task.team_id).find(
      (candidate) =>
        candidate.is_type_default && candidate.type === (closed ? "unstarted" : "completed"),
    );
    const memberAllowed = canWrite && activeTeamIds.has(task.team_id) && !task.archived_at;
    const label = state ? stateName(state) : t("unknownStatus");
    const StatusIcon = closed ? CheckCircle2 : Circle;
    return (
      <li
        key={task.id}
        className="flex min-w-0 items-center gap-1 border-b p-1 last:border-b-0 sm:gap-2 sm:px-2"
      >
        <Button
          type="button"
          size="icon"
          variant="ghost"
          className="size-10 shrink-0"
          title={label}
          disabled={!next || !memberAllowed || busy || offline}
          aria-label={t(closed ? "reopenTask" : "completeTask", { title: task.title })}
          onClick={() => {
            if (next)
              void save({
                type: "update",
                id: task.id,
                revision: task.revision,
                patch: { state_id: next.id },
              });
          }}
        >
          <StatusIcon
            aria-hidden
            className={cn("size-5", closed && "text-teal-700 dark:text-teal-400")}
          />
        </Button>
        <button
          type="button"
          className="grid min-w-0 flex-1 gap-0.5 rounded px-2 py-2 text-left hover:bg-muted/70 focus-visible:outline-2 focus-visible:outline-ring"
          onClick={() => selectTask(task.id)}
        >
          <span className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
            <span className="break-all font-mono text-xs text-muted-foreground">
              {shownId(task)}
            </span>
            <span className="min-w-0 break-words text-sm font-medium">{task.title}</span>
          </span>
          <span className="flex flex-wrap gap-x-2 text-xs text-muted-foreground">
            {group !== "state" && <span>{label}</span>}
            {task.parent_task_id && <span>{t("subtask")}</span>}
            {!projectFilter && <span className="break-words">{projectName(task.project_id)}</span>}
            {task.due_date && (
              <span
                className={cn(!closed && task.due_date < today && "font-medium text-destructive")}
              >
                {task.due_date}
              </span>
            )}
            {!!task.priority && <span>{t(`priorities.p${task.priority}`)}</span>}
            {task.assignee_member_id && (
              <span className="break-words">{assigneeName(task.assignee_member_id)}</span>
            )}
          </span>
        </button>
      </li>
    );
  }

  return (
    <section className="space-y-4">
      <div className="flex min-w-0 flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-xl font-semibold tracking-tight">{t("heading")}</h2>
          {projectScope && (
            <Button
              variant="ghost"
              size="sm"
              className="mt-1 h-auto max-w-full whitespace-normal px-0 text-left"
              onClick={clearProject}
            >
              {projectScope.name}
              <X aria-label={t("clearProject")} />
            </Button>
          )}
        </div>
        {canWrite && activeTeams.length > 0 && (
          <Button
            disabled={busy || offline}
            onClick={() =>
              openCreate({
                projectId: projectFilter || undefined,
                directionId: directionFilter || undefined,
              })
            }
          >
            <Plus aria-hidden />
            {t("newTask")}
          </Button>
        )}
      </div>
      {offline && (
        <p role="status" className="rounded-lg border p-3 text-sm">
          {t("offline")}
        </p>
      )}
      {badRead && !offline && (
        <div
          role="alert"
          className="flex items-center justify-between gap-2 rounded-lg border p-3 text-sm"
        >
          {t("loadError")}
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              void query.refetch();
              void catalog.refetch();
            }}
          >
            {common("retry")}
          </Button>
        </div>
      )}
      {error && !selected && !create && (
        <p
          role="alert"
          className="rounded-lg border border-destructive/30 p-3 text-sm text-destructive"
        >
          {error}
        </p>
      )}
      {notice && !selected && !create && (
        <div
          role="status"
          className="flex items-center justify-between gap-2 rounded-lg bg-muted px-3 py-1 text-sm"
        >
          {t("createdNotice")}
          <Button
            size="sm"
            variant="ghost"
            onClick={() => {
              selectTask(notice);
              setNotice(undefined);
            }}
          >
            {t("openTask")}
          </Button>
        </div>
      )}
      {closedNotice && view === "active" && !selected && !create && (
        <div
          role="status"
          className="flex items-center justify-between gap-2 rounded-lg bg-muted px-3 py-1 text-sm"
        >
          {t("closedNotice")}
          <Button
            size="sm"
            variant="ghost"
            onClick={() => {
              setView("all");
              setStateFilter("");
              setClosedNotice(false);
            }}
          >
            {t("views.all")}
          </Button>
        </div>
      )}
      <div className="space-y-3 rounded-xl border bg-card p-3 sm:p-4">
        <div className="relative">
          <Search aria-hidden className="absolute top-3 left-3 size-4 text-muted-foreground" />
          <Input
            type="search"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            aria-label={t("search")}
            placeholder={t("search")}
            className="pl-9"
          />
        </div>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <TaskSelect
            label={t("view")}
            value={view}
            onChange={(event) => setView(event.target.value as TaskView)}
          >
            {taskViews.map((item) => (
              <option value={item} key={item}>
                {t(`views.${item}`)}
              </option>
            ))}
          </TaskSelect>
          <TaskSelect
            label={t("groupBy")}
            value={group}
            onChange={(event) => setGroup(event.target.value as TaskGroup)}
          >
            {taskGroups.map((item) => (
              <option value={item} key={item}>
                {t(`groups.${item}`)}
              </option>
            ))}
          </TaskSelect>
          {teams.length > 1 && (
            <TaskSelect
              label={t("teamFilter")}
              value={teamFilter}
              onChange={(event) => {
                setTeamFilter(event.target.value);
                setStateFilter("");
              }}
            >
              <option value="">{t("allTeams")}</option>
              {teams.map((team) => (
                <option value={team.id} key={team.id}>
                  {team.name}
                </option>
              ))}
            </TaskSelect>
          )}
          <TaskSelect
            label={t("sort")}
            value={sort}
            onChange={(event) => setSort(event.target.value as TaskSort)}
          >
            {taskSorts.map((item) => (
              <option value={item} key={item}>
                {t(`sorts.${item}`)}
              </option>
            ))}
          </TaskSelect>
        </div>
        <details className="text-sm">
          <summary className="cursor-pointer text-muted-foreground">{t("filters")}</summary>
          <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-3">
            <TaskSelect
              label={t("projectFilter")}
              value={projectFilter}
              onChange={(event) => {
                setProjectFilter(event.target.value);
                setDirectionFilter("");
              }}
            >
              <option value="">{t("any")}</option>
              {projects.map((project) => (
                <option value={project.id} key={project.id}>
                  {project.name}
                </option>
              ))}
            </TaskSelect>
            <TaskSelect
              label={t("directionFilter")}
              value={directionFilter}
              disabled={!projectFilter}
              onChange={(event) => setDirectionFilter(event.target.value)}
            >
              <option value="">{t("any")}</option>
              {directions
                .filter((direction) => direction.project_id === projectFilter)
                .map((direction) => (
                  <option value={direction.id} key={direction.id}>
                    {direction.name}
                  </option>
                ))}
            </TaskSelect>
            <TaskSelect
              label={t("stateFilter")}
              value={stateFilter}
              onChange={(event) => setStateFilter(event.target.value)}
            >
              <option value="">{t("any")}</option>
              {states
                .filter((state) => !teamFilter || state.team_id === teamFilter)
                .map((state) => (
                  <option value={state.id} key={state.id}>
                    {stateName(state)}
                    {!teamFilter && teams.length > 1
                      ? ` · ${teamById.get(state.team_id)?.key ?? ""}`
                      : ""}
                  </option>
                ))}
            </TaskSelect>
            <TaskSelect
              label={t("assigneeFilter")}
              value={assigneeFilter}
              onChange={(event) => setAssigneeFilter(event.target.value)}
            >
              <option value="">{t("any")}</option>
              <option value="none">{t("unassigned")}</option>
              {data.members
                .filter((person) => person.kind === "human")
                .map((person) => (
                  <option key={person.id} value={person.id}>
                    {person.display_name}
                  </option>
                ))}
            </TaskSelect>
            <TaskSelect
              label={t("priorityFilter")}
              value={priorityFilter}
              onChange={(event) => setPriorityFilter(event.target.value)}
            >
              <option value="">{t("any")}</option>
              {[0, 1, 2, 3, 4].map((priority) => (
                <option value={priority} key={priority}>
                  {t(`priorities.p${priority}`)}
                </option>
              ))}
            </TaskSelect>
          </div>
        </details>
      </div>
      {!sections.length && (
        <p className="rounded-xl border p-5 text-sm text-muted-foreground" role="status">
          {reference.isFetching ? common("loading") : t("empty")}
        </p>
      )}
      {sections.map((section) => (
        <section key={section.id} className="space-y-2">
          {section.heading && (
            <h3 className="break-words px-1 text-sm font-semibold">
              {section.heading}{" "}
              <span className="font-normal tabular-nums text-muted-foreground">
                {section.tasks.length}
              </span>
            </h3>
          )}
          <ul className="rounded-xl border bg-card">{section.tasks.map(renderTask)}</ul>
        </section>
      ))}
      {create && canWrite && (
        <TaskCreateDialog
          initial={{ ...create, teamId: teamForCreate(create) }}
          teams={activeTeams}
          projects={createProjects}
          directions={availableTaskDirections(directions, directionById)}
          busy={busy}
          offline={offline}
          error={error}
          close={() => setCreate(undefined)}
          save={save}
        />
      )}
      {!create &&
        selectedId &&
        (selected && detail.data && !accessDenied(detail.error) ? (
          <TaskCard
            key={selectedId}
            task={selected}
            detail={detail.data}
            identifier={shownId(selected)}
            team={teamById.get(selected.team_id)?.name ?? ""}
            project={projectName(selected.project_id)}
            direction={selected.direction_id ? directionName(selected.direction_id) : undefined}
            unit={settingsById.get(selected.team_id)?.estimate_unit ?? "minutes"}
            states={teamStates(selected.team_id, detail.data.state_id)}
            people={data.members
              .filter(
                (person) =>
                  person.kind === "human" &&
                  person.status === "active" &&
                  links.some(
                    (link) => link.team_id === selected.team_id && link.member_id === person.id,
                  ),
              )
              .map((person) => ({ id: person.id, name: person.display_name }))}
            subtasks={tasks
              .filter((task) => task.parent_task_id === selected.id && !task.archived_at)
              .map((task) => ({ task, identifier: shownId(task) }))}
            parent={parent ? { task: parent, identifier: shownId(parent) } : undefined}
            canWrite={
              canWrite &&
              !detail.isError &&
              activeTeamIds.has(selected.team_id) &&
              !selected.archived_at
            }
            busy={busy}
            offline={offline}
            error={detail.isError ? t("loadError") : error}
            close={() => selectTask()}
            selectTask={selectTask}
            save={save}
            resetError={mutation.reset}
            createSubtask={
              !selected.project_id ||
              createProjects.some((project) => project.id === selected.project_id)
                ? () =>
                    openCreate({
                      teamId: selected.team_id,
                      projectId: selected.project_id ?? undefined,
                      directionId: selected.direction_id ?? undefined,
                      parent: selected,
                    })
                : undefined
            }
          />
        ) : (
          <Dialog
            open
            onOpenChange={(open) => {
              if (!open) selectTask();
            }}
          >
            <DialogContent className="w-[calc(100%-2rem)] rounded-xl">
              <DialogHeader>
                <DialogTitle>
                  {detail.isPending ? common("loading") : t("unavailableTask")}
                </DialogTitle>
              </DialogHeader>
              {detail.isError && (
                <Button variant="outline" onClick={() => void detail.refetch()}>
                  {common("retry")}
                </Button>
              )}
            </DialogContent>
          </Dialog>
        ))}
    </section>
  );
}
