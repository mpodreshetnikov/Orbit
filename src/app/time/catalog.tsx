"use client";

import React, { useState, type DragEvent, type ReactNode } from "react";
import { useLocale, useTranslations } from "next-intl";
import {
  BookOpen,
  BriefcaseBusiness,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Folder,
  FolderOpen,
  GripVertical,
  Heart,
  House,
  MoreHorizontal,
  Plus,
  Sparkles,
  Trash2,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import {
  TimeCatalogError,
  useTimeCatalog,
  useTimeCatalogMutation,
  type TimeCatalogAction,
} from "@/hooks/use-time-catalog";
import type { TimeWorkspace } from "@/hooks/use-time-workspace";
import {
  CatalogDialog,
  mondayFor,
  type CatalogDialogState,
  type CatalogItem,
} from "./catalog-dialog";
import { achievedInGoalWeek, goalWeekRange, goalWeekStart } from "./week-goal-model";

const colors = [
  "bg-teal-100 text-teal-900 dark:bg-teal-950 dark:text-teal-200",
  "bg-blue-100 text-blue-900 dark:bg-blue-950 dark:text-blue-200",
  "bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-200",
  "bg-rose-100 text-rose-900 dark:bg-rose-950 dark:text-rose-200",
  "bg-indigo-100 text-indigo-900 dark:bg-indigo-950 dark:text-indigo-200",
];
const icons = {
  home: House,
  briefcase: BriefcaseBusiness,
  heart: Heart,
  book: BookOpen,
  sparkles: Sparkles,
};
type Project = Extract<CatalogItem, { kind: "project" }>;
type Direction = Extract<CatalogItem, { kind: "direction" }>;
type Goal = Extract<CatalogItem, { kind: "goal" }>;
type MenuAction = { label: string; run: () => void };
type DropZone = "before" | "after" | "inside";

function isClosed(project: Project) {
  return project.status === "completed" || project.status === "canceled";
}

function ProjectMark({ project }: { project: Project }) {
  const Icon =
    project.icon && Object.hasOwn(icons, project.icon)
      ? icons[project.icon as keyof typeof icons]
      : Folder;
  return (
    <span
      aria-hidden
      className={cn("grid size-10 shrink-0 place-items-center rounded-lg", colors[project.color])}
    >
      <Icon className="size-5" />
    </span>
  );
}

function RowMenu({ name, actions, busy }: { name: string; actions: MenuAction[]; busy: boolean }) {
  const t = useTranslations("time.catalog");
  if (!actions.length) return null;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          size="icon"
          variant="ghost"
          className="size-9 shrink-0"
          aria-label={t("actions", { name })}
          disabled={busy}
        >
          <MoreHorizontal aria-hidden />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {actions.map(({ label, run }) => (
          <DropdownMenuItem key={label} onSelect={run}>
            {label}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function TimeCatalog({
  data,
  initialWeek,
  onShowTasks,
  onOpenTrash,
  onOpenGoal,
}: {
  data: TimeWorkspace;
  initialWeek?: string;
  onShowTasks?: (projectId: string, create: boolean, directionId?: string) => void;
  onOpenTrash?: (week: string, kind?: "goal") => void;
  onOpenGoal?: (goalId: string, weekStart: string, projectId: string) => void;
}) {
  const t = useTranslations("time.catalog");
  const task = useTranslations("time.task");
  const trash = useTranslations("time.trash");
  const agenda = useTranslations("time.goals");
  const common = useTranslations("common");
  const locale = useLocale();
  const { workspace, me } = data;
  const catalog = useTimeCatalog(workspace.id);
  const mutation = useTimeCatalogMutation(workspace.id);
  const [projectId, setProjectId] = useState<string>();
  const currentWeek = goalWeekStart(workspace.time_zone);
  const [week, setWeek] = useState(() => initialWeek ?? currentWeek);
  const [dialog, setDialog] = useState<CatalogDialogState>();
  const [undo, setUndo] = useState<TimeCatalogAction>();
  const [drag, setDrag] = useState<CatalogItem>();
  const [drop, setDrop] = useState<{ id: string; zone: DropZone }>();
  const busy = mutation.isPending;

  function open(next: CatalogDialogState) {
    mutation.reset();
    setDialog(next);
  }

  async function save(action: TimeCatalogAction) {
    try {
      await mutation.mutateAsync(action);
      if (action.type === "trash")
        setUndo({
          kind: action.kind,
          id: action.id,
          type: "undoTrash",
          revision: action.revision + 1,
        });
      if (action.type === "undoTrash") setUndo(undefined);
      if (action.type === "createGoal") setWeek(action.weekStart);
      if (
        action.type === "edit" &&
        // Stryker disable next-line ConditionalExpression: only goal edits from the catalog carry week_start.
        action.kind === "goal" &&
        typeof action.patch.week_start === "string"
      ) {
        setWeek(action.patch.week_start);
      }
      return true;
    } catch (error) {
      if (error instanceof TimeCatalogError && error.code === "PT409") setDialog(undefined);
      return false;
    }
  }

  if (catalog.isPending)
    return (
      <p role="status" className="py-10 text-center text-muted-foreground">
        {common("loading")}
      </p>
    );
  if (catalog.isError || !catalog.data)
    return (
      <div className="space-y-3 rounded-xl border p-5">
        <p role="alert">{t("loadError")}</p>
        <Button variant="outline" onClick={() => void catalog.refetch()}>
          {common("retry")}
        </Button>
      </div>
    );

  const member = me.kind === "human" && ["member", "admin", "owner"].includes(me.role);
  const myTeamIds = new Set(
    data.links.filter((link) => link.member_id === me.id).map((link) => link.team_id),
  );
  const joined = data.teams.filter((team) => myTeamIds.has(team.id) && !team.archived_at);
  const openTeams = new Set(joined.map((team) => team.id));
  const editableProjects = new Set(
    catalog.data.teams.filter((team) => openTeams.has(team.team_id)).map((team) => team.project_id),
  );
  const projects: Project[] = catalog.data.projects.map((p) => ({
    ...p,
    kind: "project",
    color: p.color_index,
    deletedAt: p.deleted_at,
  }));
  const directions: Direction[] = catalog.data.directions.map((d) => ({
    ...d,
    kind: "direction",
    projectId: d.project_id,
    parentId: d.parent_id,
    closed: Boolean(d.closed_at),
    color: d.color_index,
    deletedAt: d.deleted_at,
  }));
  const goals: Goal[] = catalog.data.goals.map((g) => ({
    ...g,
    kind: "goal",
    projectId: g.project_id,
    name: g.title,
    weekStart: g.week_start,
    completed: Boolean(g.completed_at),
    completedAt: g.completed_at,
    deletedAt: g.deleted_at,
    periodClosed: Boolean(g.period_closed_at),
  }));
  const directionsById = new Map(directions.map((direction) => [direction.id, direction]));
  const activeProjects = projects.filter((project) => !project.deletedAt);
  const current = activeProjects.find((project) => project.id === projectId);
  const projectDirections = directions.filter(
    (direction) => direction.projectId === current?.id && !direction.deletedAt,
  );
  const projectGoals = goals.filter(
    (goal) => goal.projectId === current?.id && goal.weekStart === week && !goal.deletedAt,
  );
  const goalsDone = projectGoals.filter((goal) =>
    achievedInGoalWeek(goal.completedAt ?? null, week, workspace.time_zone),
  ).length;
  const currentWritable = Boolean(member && current && editableProjects.has(current.id));
  const error =
    mutation.error instanceof TimeCatalogError && mutation.error.code === "PT409"
      ? t("stale")
      : mutation.isError
        ? t("saveError")
        : null;

  function canEdit(item: CatalogItem) {
    return member && editableProjects.has(item.kind === "project" ? item.id : item.projectId);
  }

  function canReorder(item: CatalogItem) {
    if (!canEdit(item) || busy) return false;
    const openProject = Boolean(current && !isClosed(current));
    switch (item.kind) {
      case "project":
        return true;
      case "direction":
        return openProject && !hasClosedAncestor(item, true);
      case "goal":
        return openProject;
    }
  }

  function hasClosedAncestor(direction: Direction, includeSelf: boolean) {
    let candidate = includeSelf ? direction : directionsById.get(direction.parentId ?? "");
    while (candidate) {
      if (candidate.closed || candidate.deletedAt) return true;
      candidate = directionsById.get(candidate.parentId ?? "");
    }
    return false;
  }

  function directionBranchIds(id: string) {
    const branch = new Set([id]);
    for (const parentId of branch) {
      for (const child of directions.filter((direction) => direction.parentId === parentId)) {
        branch.add(child.id);
      }
    }
    return branch;
  }

  function reorder(item: CatalogItem, beforeId?: string, inside?: Direction) {
    if (item.kind === "direction") {
      void save({
        type: "moveDirection",
        id: item.id,
        revision: item.revision,
        projectId: inside?.projectId ?? item.projectId,
        parentId: inside?.id ?? item.parentId ?? undefined,
        beforeId,
      });
    } else {
      void save({
        type: "reorder",
        id: item.id,
        revision: item.revision,
        kind: item.kind,
        beforeId,
      });
    }
  }

  function menu(item: CatalogItem, siblings?: CatalogItem[]): MenuAction[] {
    if (!canEdit(item)) return [];
    const edit = { label: t("edit"), run: () => open({ type: "edit", item }) };
    const actions: MenuAction[] = [];
    if (item.kind === "goal") {
      if (!item.periodClosed) actions.push(edit);
    } else {
      const closed = item.kind === "project" ? isClosed(item) : item.closed;
      actions.push(edit, {
        label: t(closed ? "reopen" : "close"),
        run: () => void save({ type: "edit", ...item, patch: { closed: !closed } }),
      });
    }
    if (item.kind === "direction") {
      actions.push({ label: t("move"), run: () => open({ type: "move", item }) });
      if (onShowTasks && !hasClosedAncestor(item, true) && current && !isClosed(current)) {
        actions.push({
          label: task("newTask"),
          run: () => onShowTasks(item.projectId, true, item.id),
        });
      }
    }
    if (siblings) {
      const lane = siblings.filter(canEdit);
      const index = lane.findIndex((sibling) => sibling.id === item.id);
      if (index > 0) {
        actions.push({ label: t("up"), run: () => reorder(item, lane[index - 1].id) });
        if (index > 1) actions.push({ label: t("top"), run: () => reorder(item, lane[0].id) });
      }
      if (lane[index] && lane[index + 1]) {
        actions.push({ label: t("down"), run: () => reorder(item, lane[index + 2]?.id) });
        if (index < lane.length - 2) actions.push({ label: t("bottom"), run: () => reorder(item) });
      }
    }
    actions.push({ label: t("trashAction"), run: () => open({ type: "trash", item }) });
    return actions;
  }

  function dragZone(event: DragEvent, item: CatalogItem): DropZone | undefined {
    if (!drag || drag.id === item.id || drag.kind !== item.kind || !canReorder(item)) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const offset = (event.clientY - rect.top) / rect.height;
    if (item.kind === "direction") {
      if (directionBranchIds(drag.id).has(item.id)) return;
      if (offset >= 0.3 && offset <= 0.7) return "inside";
    }
    return offset < 0.5 ? "before" : "after";
  }

  function row(item: CatalogItem, siblings: CatalogItem[], content: ReactNode, depth = 0) {
    const movable = canReorder(item);
    return (
      <div
        className={cn(
          "relative flex min-w-0 items-center gap-2 rounded-md px-2 py-1.5 sm:gap-3 sm:px-3",
          drop?.id === item.id &&
            (drop.zone === "inside"
              ? "bg-teal-200/50 dark:bg-teal-900/50"
              : drop.zone === "before"
                ? "shadow-[inset_0_2px_theme(colors.teal.600)]"
                : "shadow-[inset_0_-2px_theme(colors.teal.600)]"),
        )}
        style={{ marginInlineStart: Math.min(depth, 5) * 13 }}
        onDragOver={(event) => {
          const zone = dragZone(event, item);
          if (zone) {
            event.preventDefault();
            event.dataTransfer.dropEffect = "move";
            setDrop({ id: item.id, zone });
          }
        }}
        onDrop={(event) => {
          const zone = dragZone(event, item);
          if (!drag || !zone) return;
          event.preventDefault();
          setDrop(undefined);
          setDrag(undefined);
          if (
            zone === "inside" &&
            // Stryker disable next-line ConditionalExpression: dragZone only returns inside for directions.
            item.kind === "direction"
          )
            reorder(drag, undefined, item);
          else {
            const lane = siblings.filter((sibling) => sibling.id !== drag.id && canEdit(sibling));
            const target = lane.findIndex((sibling) => sibling.id === item.id);
            if (item.kind === "direction") {
              void save({
                type: "moveDirection",
                id: drag.id,
                revision: drag.revision,
                projectId: item.projectId,
                parentId: item.parentId ?? undefined,
                beforeId: zone === "before" ? item.id : lane[target + 1]?.id,
              });
            } else reorder(drag, zone === "before" ? item.id : lane[target + 1]?.id);
          }
        }}
      >
        {depth > 0 && (
          <span
            aria-hidden
            className="absolute -left-2 top-0 h-1/2 w-2 rounded-bl border-b border-l"
          />
        )}
        {movable && (
          <span
            draggable
            aria-hidden
            className="hidden cursor-grab text-muted-foreground sm:inline-flex"
            onDragStart={(event) => {
              event.dataTransfer.setData("text/plain", item.id);
              event.dataTransfer.effectAllowed = "move";
              setDrag(item);
            }}
            onDragEnd={() => {
              setDrag(undefined);
              setDrop(undefined);
            }}
          >
            <GripVertical className="size-4" />
          </span>
        )}
        {content}
        <RowMenu
          name={item.name}
          actions={menu(item, movable ? siblings : undefined)}
          busy={busy}
        />
      </div>
    );
  }

  function directionNode(direction: Direction, depth: number, includeClosed: boolean): ReactNode {
    const siblings = projectDirections.filter(
      (candidate) => candidate.parentId === direction.parentId,
    );
    const children = projectDirections.filter(
      (candidate) => candidate.parentId === direction.id && (includeClosed || !candidate.closed),
    );
    return (
      <li key={direction.id} className="border-b last:border-b-0">
        {row(
          direction,
          siblings,
          <>
            {children.length ? (
              <FolderOpen
                aria-hidden
                className={cn("size-7 shrink-0 rounded-md p-1.5", colors[direction.color])}
              />
            ) : (
              <Folder
                aria-hidden
                className={cn("size-7 shrink-0 rounded-md p-1.5", colors[direction.color])}
              />
            )}
            <span className="min-w-0 flex-1 break-words text-sm font-medium">{direction.name}</span>
          </>,
          depth,
        )}
        {children.length > 0 && (
          <ul className="bg-muted/25">
            {children.map((child) => directionNode(child, depth + 1, includeClosed))}
          </ul>
        )}
      </li>
    );
  }

  function projectList(items: Project[]) {
    return (
      <ul className="divide-y rounded-xl border bg-card">
        {items.map((item) => (
          <li key={item.id}>
            {row(
              item,
              activeProjects,
              <>
                <ProjectMark project={item} />
                <button
                  type="button"
                  className="min-h-10 min-w-0 flex-1 rounded text-left focus-visible:outline-2 focus-visible:outline-ring"
                  onClick={() => setProjectId(item.id)}
                >
                  <span className="block break-words text-sm font-semibold">{item.name}</span>
                  <span className="text-xs tabular-nums text-muted-foreground">
                    PRJ-{item.number}
                  </span>
                </button>
              </>,
            )}
          </li>
        ))}
      </ul>
    );
  }

  const openProjects = activeProjects.filter((item) => !isClosed(item));
  const closedProjects = activeProjects.filter(isClosed);
  const closedDirections = projectDirections.filter(
    (item) => item.closed && !hasClosedAncestor(item, false),
  );
  const roots = projectDirections.filter((item) => !item.parentId && !item.closed);
  const blockedParents =
    dialog?.type === "move" ? directionBranchIds(dialog.item.id) : new Set<string>();
  const targetProjects = openProjects.filter(canEdit);
  const targets = new Set(targetProjects.map((item) => item.id));
  const possibleParents = directions.filter(
    (item) =>
      targets.has(item.projectId) && !hasClosedAncestor(item, true) && !blockedParents.has(item.id),
  );

  return (
    <section className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        {current ? (
          <Button
            variant="ghost"
            size="sm"
            className="-ml-2 text-muted-foreground"
            aria-label={t("back")}
            onClick={() => setProjectId(undefined)}
          >
            <ChevronLeft aria-hidden />
            {agenda("allProjects")}
          </Button>
        ) : (
          <h2 className="text-xl font-semibold tracking-tight">{t("projects")}</h2>
        )}
        <div className="flex flex-wrap gap-2">
          {!current && onOpenTrash && (
            <Button variant="outline" onClick={() => onOpenTrash(week)}>
              <Trash2 aria-hidden />
              {t("trash")}
            </Button>
          )}
          {!current && member && joined.length > 0 && (
            <Button onClick={() => open({ type: "createProject" })}>
              <Plus aria-hidden />
              {t("newProject")}
            </Button>
          )}
        </div>
      </div>
      {error && !dialog && (
        <p
          role="alert"
          className="rounded-md border border-destructive/30 p-3 text-sm text-destructive"
        >
          {error}
        </p>
      )}
      {undo && !error && (
        <div
          role="status"
          className="flex items-center justify-between gap-3 rounded-lg bg-muted px-3 py-1 text-sm"
        >
          {t("trashed")}
          <Button variant="ghost" size="sm" disabled={busy} onClick={() => void save(undo)}>
            {t("undo")}
          </Button>
        </div>
      )}
      {current ? (
        <>
          <header className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2 border-b pb-4">
            <ProjectMark project={current} />
            <div className="min-w-0 flex-[1_1_10rem]">
              <p className="text-xs tabular-nums text-muted-foreground">
                PRJ-{current.number} · {t(`status.${current.status}`)}
              </p>
              <h2 className="break-words text-xl font-semibold tracking-tight sm:text-2xl">
                {current.name}
              </h2>
            </div>
            <div className="ml-auto flex flex-wrap items-center gap-1.5 max-[359px]:flex-nowrap max-[359px]:gap-1">
              {onShowTasks && (
                <>
                  {currentWritable && !isClosed(current) && (
                    <Button
                      size="sm"
                      className="max-[359px]:px-2"
                      onClick={() => onShowTasks(current.id, true)}
                    >
                      <Plus aria-hidden className="max-[359px]:hidden" />
                      {task("newTask")}
                    </Button>
                  )}
                  <Button
                    size="sm"
                    variant="outline"
                    className="max-[359px]:px-2"
                    onClick={() => onShowTasks(current.id, false)}
                  >
                    {task("projectTasks")}
                  </Button>
                </>
              )}
              <RowMenu name={current.name} actions={menu(current, activeProjects)} busy={busy} />
            </div>
          </header>
          <div className="space-y-7">
            <section className="min-w-0 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="font-semibold">{t("weeklyGoals")}</h3>
                <div className="flex items-center gap-1">
                  {currentWritable && !isClosed(current) && (
                    <Button
                      variant="ghost"
                      size="sm"
                      className="size-8 px-0 text-teal-700 sm:w-auto sm:px-2 dark:text-teal-400"
                      aria-label={t("newGoal")}
                      title={t("newGoal")}
                      onClick={() =>
                        open({ type: "createGoal", projectId: current.id, weekStart: week })
                      }
                    >
                      <Plus aria-hidden />
                      <span className="hidden sm:inline">{t("newGoal")}</span>
                    </Button>
                  )}
                  {onOpenTrash && (
                    <Button
                      variant="ghost"
                      size="icon"
                      className="size-8 text-muted-foreground"
                      aria-label={trash("deletedGoals")}
                      title={trash("deletedGoals")}
                      onClick={() => onOpenTrash(week, "goal")}
                    >
                      <Trash2 aria-hidden />
                    </Button>
                  )}
                </div>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 border-b pb-2 sm:gap-x-6">
                <div className="flex min-w-0 items-center gap-0.5">
                  <Button
                    variant="ghost"
                    size="icon"
                    className="size-7 shrink-0"
                    aria-label={t("previousWeek")}
                    onClick={() => setWeek(mondayFor(week, -7))}
                  >
                    <ChevronLeft aria-hidden />
                  </Button>
                  <div className="relative flex min-w-0 items-center gap-1.5 px-1 text-sm font-medium tabular-nums">
                    <CalendarDays
                      className="hidden size-4 shrink-0 text-muted-foreground sm:block"
                      aria-hidden
                    />
                    <span
                      aria-current={week === currentWeek ? "date" : undefined}
                      title={goalWeekRange(week, locale)}
                    >
                      <span className="whitespace-nowrap sm:hidden" aria-hidden>
                        {goalWeekRange(week, locale, false)}
                      </span>
                      <span className="sr-only sm:not-sr-only">{goalWeekRange(week, locale)}</span>
                    </span>
                    <Input
                      aria-label={t("weekStart")}
                      className="absolute inset-0 h-full cursor-pointer opacity-0 focus-visible:opacity-100"
                      type="date"
                      value={week}
                      onChange={(event) => {
                        if (event.target.value) setWeek(mondayFor(event.target.value));
                      }}
                    />
                  </div>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="size-7 shrink-0"
                    aria-label={t("nextWeek")}
                    onClick={() => setWeek(mondayFor(week, 7))}
                  >
                    <ChevronRight aria-hidden />
                  </Button>
                  {week === currentWeek && (
                    <span className="hidden whitespace-nowrap px-1 text-xs font-medium text-teal-700 sm:inline dark:text-teal-400">
                      {agenda("currentWeek")}
                    </span>
                  )}
                </div>
                {projectGoals.length > 0 && (
                  <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
                    <progress
                      aria-label={agenda("goalCountProgress", {
                        done: goalsDone,
                        total: projectGoals.length,
                      })}
                      value={goalsDone}
                      max={projectGoals.length}
                      className="h-1 w-10 overflow-hidden rounded-full bg-muted sm:w-32 [&::-moz-progress-bar]:bg-teal-600 [&::-webkit-progress-bar]:bg-muted [&::-webkit-progress-value]:bg-teal-600"
                    />
                    <span aria-hidden className="text-xs tabular-nums text-muted-foreground">
                      {goalsDone}/{projectGoals.length}
                    </span>
                  </div>
                )}
              </div>
              {projectGoals.length ? (
                <ul className="divide-y rounded-lg border bg-card">
                  {projectGoals.map((goal) => (
                    <li key={goal.id}>
                      {row(
                        goal,
                        projectGoals,
                        <div className="flex min-h-9 min-w-0 flex-1 items-center gap-3 text-sm font-medium">
                          <input
                            type="checkbox"
                            aria-label={goal.name}
                            checked={goal.completed}
                            disabled={
                              !currentWritable || busy || (goal.completed && goal.periodClosed)
                            }
                            className="size-4 shrink-0 accent-teal-700"
                            onChange={(event) =>
                              void save({
                                type: "edit",
                                ...goal,
                                patch: { completed: event.target.checked },
                              })
                            }
                          />
                          {onOpenGoal ? (
                            <button
                              type="button"
                              className="min-h-9 min-w-0 flex-1 break-words rounded text-left hover:underline focus-visible:outline-2 focus-visible:outline-ring"
                              onClick={() => onOpenGoal(goal.id, week, current.id)}
                            >
                              {goal.name}
                            </button>
                          ) : (
                            <span className="min-w-0 flex-1 break-words">{goal.name}</span>
                          )}
                        </div>,
                      )}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="rounded-xl border p-4 text-sm text-muted-foreground">
                  {t("emptyGoals")}
                </p>
              )}
            </section>
            <section className="min-w-0 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="font-semibold">{t("directions")}</h3>
                {currentWritable && !isClosed(current) && (
                  <Button
                    variant="ghost"
                    size="sm"
                    className="text-teal-700 dark:text-teal-400"
                    onClick={() => open({ type: "createDirection", projectId: current.id })}
                  >
                    <Plus aria-hidden />
                    {t("newDirection")}
                  </Button>
                )}
              </div>
              {roots.length ? (
                <ul className="rounded-lg border bg-card">
                  {roots.map((item) => directionNode(item, 0, false))}
                </ul>
              ) : (
                <p className="rounded-xl border p-4 text-sm text-muted-foreground">
                  {t("emptyDirections")}
                </p>
              )}
              {closedDirections.length > 0 && (
                <details className="rounded-xl border bg-card">
                  <summary className="cursor-pointer p-3 text-sm font-medium">
                    {t("closedDirections")}
                  </summary>
                  <ul className="border-t">
                    {closedDirections.map((item) => directionNode(item, 0, true))}
                  </ul>
                </details>
              )}
            </section>
          </div>
        </>
      ) : (
        <>
          {openProjects.length > 0 ? (
            projectList(openProjects)
          ) : (
            <p className="rounded-xl border p-5 text-sm text-muted-foreground">
              {t("emptyProjects")}
            </p>
          )}
          {closedProjects.length > 0 && (
            <section className="space-y-2">
              <h3 className="text-sm font-semibold">{t("closedProjects")}</h3>
              {projectList(closedProjects)}
            </section>
          )}
        </>
      )}
      {dialog && (
        <CatalogDialog
          key={dialog.type}
          workspaceId={workspace.id}
          state={dialog}
          teams={joined}
          projects={targetProjects}
          parents={possibleParents}
          busy={busy}
          error={error}
          close={() => setDialog(undefined)}
          save={save}
        />
      )}
    </section>
  );
}
