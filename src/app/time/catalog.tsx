"use client";

import React, { useEffect, useMemo, useRef, useState, type DragEvent, type ReactNode } from "react";
import { useLocale, useTranslations } from "next-intl";
import {
  BookOpen,
  BriefcaseBusiness,
  CalendarDays,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Folder,
  FolderOpen,
  GripVertical,
  Heart,
  House,
  Inbox,
  MoreHorizontal,
  Plus,
  Search,
  Sparkles,
  Trash2,
  X,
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
import { useTimeTasks } from "@/hooks/use-time-tasks";
import type { TimeWorkspace } from "@/hooks/use-time-workspace";
import {
  CatalogDialog,
  mondayFor,
  type CatalogDialogState,
  type CatalogItem,
} from "./catalog-dialog";
import { ProjectTaskDialog } from "./project-task-dialog";
import { projectCounts, type Direction } from "./project-tree";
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
type Goal = Extract<CatalogItem, { kind: "goal" }>;
type MenuAction = { label: string; run: () => void };
type DropZone = "before" | "after" | "inside";
type Position = { ids?: string[]; scrollTop: number };
type TaskDialog = { projectId: string; taskId?: string };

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
  active = true,
  initialWeek,
  onShowTasks,
  onOpenTrash,
  onOpenGoal,
}: {
  data: TimeWorkspace;
  active?: boolean;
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
  const tasks = useTimeTasks(workspace.id);
  const mutation = useTimeCatalogMutation(workspace.id);
  const [projectId, setProjectId] = useState<string>();
  const [catalogSearch, setCatalogSearch] = useState("");
  const [closedProjectsOpen, setClosedProjectsOpen] = useState(false);
  const [taskDialog, setTaskDialog] = useState<TaskDialog>();
  const surface = useRef<HTMLElement>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  const catalogPosition = useRef<Position>(null);
  const restorePosition = useRef<Position>(null);
  const openedProject = useRef<string>(null);
  const currentWeek = goalWeekStart(workspace.time_zone);
  const [week, setWeek] = useState(() => initialWeek ?? currentWeek);
  const [dialog, setDialog] = useState<CatalogDialogState>();
  const [undo, setUndo] = useState<TimeCatalogAction>();
  const [drag, setDrag] = useState<CatalogItem>();
  const [drop, setDrop] = useState<{ id: string; zone: DropZone }>();
  const busy = mutation.isPending;
  const catalogQuery = catalogSearch.trim().toLocaleLowerCase(locale);
  const noProject = t("noProject");
  const catalogData = useMemo(() => {
    if (!catalog.data) return undefined;
    return {
      ...catalog.data,
      directions: catalog.data.directions.map(
        (direction): Direction => ({
          ...direction,
          kind: "direction",
          projectId: direction.project_id,
          parentId: direction.parent_id,
          closed: Boolean(direction.closed_at),
          color: direction.color_index,
          deletedAt: direction.deleted_at,
        }),
      ),
    };
  }, [catalog.data]);
  const counts = useMemo(
    () =>
      catalogData && tasks.data && !tasks.isError
        ? projectCounts(catalogData.directions, tasks.data)
        : undefined,
    [catalogData, tasks.data, tasks.isError],
  );
  const currentProjectVisible = catalog.data?.projects.some(
    (item) => item.id === projectId && !item.deleted_at,
  );

  function rememberPosition(id: string) {
    const ids = [...surface.current!.querySelectorAll<HTMLElement>("[data-catalog-focus]")].map(
      (node) => node.dataset.catalogFocus!,
    );
    const following = ids.splice(ids.indexOf(id) + 1);
    ids.pop();
    return {
      ids: [id, ...following, ...ids.reverse()],
      scrollTop: document.scrollingElement?.scrollTop ?? 0,
    };
  }

  useEffect(() => {
    if (!active || dialog || taskDialog || !restorePosition.current) return;
    if (projectId && !currentProjectVisible) return;
    const position = restorePosition.current;
    const frame = requestAnimationFrame(() => {
      const section = surface.current;
      if (!section) return;
      restorePosition.current = null;
      const nodes = new Map(
        [...section.querySelectorAll<HTMLElement>("[data-catalog-focus]")].map((node) => [
          node.dataset.catalogFocus,
          node,
        ]),
      );
      const row = nodes.get(position.ids?.find((id) => nodes.has(id)));
      const target = row ?? section.querySelector<HTMLElement>("[data-catalog-heading]")!;
      target.focus({ preventScroll: true });
      if (document.scrollingElement) document.scrollingElement.scrollTop = position.scrollTop;
    });
    return () => cancelAnimationFrame(frame);
  }, [
    active,
    projectId,
    currentProjectVisible,
    dialog,
    taskDialog,
    catalog.isError,
    catalog.isPending,
  ]);

  useEffect(() => {
    if (projectId && currentProjectVisible) openedProject.current = projectId;
    else if (openedProject.current === projectId && catalog.data) {
      restorePosition.current = catalogPosition.current;
      setProjectId(undefined);
      setTaskDialog(undefined);
      setDialog(undefined);
    }
  }, [projectId, currentProjectVisible, catalog.data]);

  function openProject(id: string, position: Position | null = rememberPosition(id)) {
    catalogPosition.current = position;
    setProjectId(id);
    restorePosition.current = { scrollTop: 0 };
  }

  function openTask(next: TaskDialog, origin: string) {
    restorePosition.current = rememberPosition(origin);
    setTaskDialog(next);
  }

  function open(next: CatalogDialogState) {
    if (!current)
      restorePosition.current = rememberPosition("item" in next ? next.item.id : next.type);
    mutation.reset();
    setDialog(next);
  }

  async function save(action: TimeCatalogAction) {
    try {
      const createdId = await mutation.mutateAsync(action);
      if (action.type === "createProject" && typeof createdId === "string")
        openProject(createdId, restorePosition.current);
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

  if (!active) return null;
  if (catalog.isPending)
    return (
      <p role="status" className="py-10 text-center text-muted-foreground">
        {common("loading")}
      </p>
    );
  if (catalog.isError || !catalogData)
    return (
      <div className="space-y-3 rounded-xl border p-5">
        <p role="alert">{t("loadError")}</p>
        <Button variant="outline" onClick={() => void catalog.refetch()}>
          {common("retry")}
        </Button>
      </div>
    );

  const { directions } = catalogData;
  const member = me.kind === "human" && ["member", "admin", "owner"].includes(me.role);
  const myTeamIds = new Set(
    data.links.filter((link) => link.member_id === me.id).map((link) => link.team_id),
  );
  const joined = data.teams.filter((team) => myTeamIds.has(team.id) && !team.archived_at);
  const openTeams = new Set(joined.map((team) => team.id));
  const editableProjects = new Set(
    catalogData.teams.filter((team) => openTeams.has(team.team_id)).map((team) => team.project_id),
  );
  const projects: Project[] = catalogData.projects.map((p) => ({
    ...p,
    kind: "project",
    color: p.color_index,
    deletedAt: p.deleted_at,
  }));
  const goals: Goal[] = catalogData.goals.map((g) => ({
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
        return !catalogQuery;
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
    if (item.kind === "project" && !isClosed(item) && !current) {
      actions.push({
        label: task("newTask"),
        run: () => openTask({ projectId: item.id }, item.id),
      });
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

  function countText(id: string) {
    if (!counts) return t(tasks.isError ? "countError" : "countLoading");
    const count = counts.get(id) ?? { tasks: 0, directions: 0 };
    const taskCount = t("openTaskCount", { count: count.tasks });
    return id
      ? `${t("openDirectionCount", { count: count.directions })} · ${taskCount}`
      : taskCount;
  }

  function projectList(items: Project[]) {
    return (
      <ul className="space-y-2">
        {items.map((item) => (
          <li key={item.id} className="rounded-xl border bg-card">
            {row(
              item,
              activeProjects,
              <button
                type="button"
                data-catalog-focus={item.id}
                aria-label={`${item.name} PRJ-${item.number} · ${t(`status.${item.status}`)} ${countText(item.id)}`}
                className="flex min-h-14 min-w-0 flex-1 items-center gap-3 rounded text-left focus-visible:outline-2 focus-visible:outline-ring"
                onClick={() => openProject(item.id)}
              >
                <ProjectMark project={item} />
                <span className="min-w-0 flex-1">
                  <span className="block break-words text-sm font-semibold">{item.name}</span>
                  <span className="block text-xs tabular-nums text-muted-foreground">
                    PRJ-{item.number} · {t(`status.${item.status}`)}
                  </span>
                  <span className="block text-xs tabular-nums text-muted-foreground">
                    {countText(item.id)}
                  </span>
                </span>
                <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden />
              </button>,
            )}
          </li>
        ))}
      </ul>
    );
  }

  function searchField(value: string, setValue: (value: string) => void, label: string) {
    return (
      <div className="relative min-w-0 flex-1">
        <Search
          aria-hidden
          className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
        />
        <Input
          ref={searchInput}
          value={value}
          placeholder={label}
          aria-label={label}
          className={cn("min-h-11 bg-card ps-9 sm:min-h-9", value ? "pe-12 sm:pe-10" : "pe-3")}
          onChange={(event) => setValue(event.target.value)}
        />
        {value && (
          <Button
            variant="ghost"
            size="icon"
            className="absolute end-0 top-0 size-11 sm:size-9"
            aria-label={t("clearSearch")}
            onClick={() => {
              searchInput.current!.focus();
              setValue("");
            }}
          >
            <X aria-hidden />
          </Button>
        )}
      </div>
    );
  }

  function noResults(clear: () => void) {
    return (
      <div className="space-y-2 rounded-xl border p-5 text-sm text-muted-foreground">
        <p>{t("noResults")}</p>
        <Button size="sm" variant="outline" onClick={clear}>
          {t("clearSearch")}
        </Button>
      </div>
    );
  }

  const matchesProject = (item: Project) =>
    item.name.toLocaleLowerCase(locale).includes(catalogQuery) ||
    `prj-${item.number}`.includes(catalogQuery);
  const openProjects = activeProjects.filter((item) => !isClosed(item));
  const closedProjects = activeProjects.filter(isClosed);
  const visibleOpenProjects = openProjects.filter(matchesProject);
  const visibleClosedProjects = closedProjects.filter(matchesProject);
  const showNoProject = noProject.toLocaleLowerCase(locale).includes(catalogQuery);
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

  function openTrash(focusId: "trash" | "goal-trash", navigate: () => void) {
    restorePosition.current = rememberPosition(focusId);
    navigate();
  }

  return (
    <section ref={surface} className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        {current ? (
          <Button
            variant="ghost"
            size="sm"
            className="-ml-2 text-muted-foreground"
            aria-label={t("back")}
            onClick={() => {
              restorePosition.current = catalogPosition.current;
              setProjectId(undefined);
            }}
          >
            <ChevronLeft aria-hidden />
            {agenda("allProjects")}
          </Button>
        ) : (
          <h2 tabIndex={-1} data-catalog-heading className="text-xl font-semibold tracking-tight">
            {t("projects")}{" "}
            <span className="align-middle text-sm tabular-nums text-muted-foreground">
              {activeProjects.length}
            </span>
          </h2>
        )}
        <div className="ms-auto flex shrink-0 items-center gap-0.5 sm:gap-1">
          {!current && onOpenTrash && (
            <Button
              variant="outline"
              aria-label={t("trash")}
              title={t("trash")}
              size="icon"
              className="size-11 sm:size-9"
              data-catalog-focus="trash"
              onClick={() => openTrash("trash", () => onOpenTrash(week))}
            >
              <Trash2 aria-hidden />
            </Button>
          )}
          {!current && member && joined.length > 0 && (
            <Button
              className="min-h-11"
              data-catalog-focus="createProject"
              onClick={() => open({ type: "createProject" })}
            >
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
              <h2
                tabIndex={-1}
                data-catalog-heading
                className="break-words text-xl font-semibold tracking-tight sm:text-2xl"
              >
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
                      data-catalog-focus="project-new-task"
                      onClick={() => {
                        restorePosition.current = rememberPosition("project-new-task");
                        onShowTasks(current.id, true);
                      }}
                    >
                      <Plus aria-hidden className="max-[359px]:hidden" />
                      {task("newTask")}
                    </Button>
                  )}
                  <Button
                    size="sm"
                    variant="outline"
                    className="max-[359px]:px-2"
                    data-catalog-focus="project-tasks"
                    onClick={() => {
                      restorePosition.current = rememberPosition("project-tasks");
                      onShowTasks(current.id, false);
                    }}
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
                      data-catalog-focus="goal-trash"
                      onClick={() => openTrash("goal-trash", () => onOpenTrash(week, "goal"))}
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
          {searchField(catalogSearch, setCatalogSearch, t("findProject"))}
          {tasks.isError && (
            <div className="flex flex-wrap items-center gap-2 text-sm" role="alert">
              {t("countError")}
              <Button variant="outline" size="sm" onClick={() => void tasks.refetch()}>
                {common("retry")}
              </Button>
            </div>
          )}
          {visibleOpenProjects.length > 0 && projectList(visibleOpenProjects)}
          {visibleClosedProjects.length > 0 && (
            <section className="space-y-2">
              <Button
                variant="ghost"
                className="min-h-11"
                aria-expanded={Boolean(catalogQuery) || closedProjectsOpen}
                disabled={Boolean(catalogQuery)}
                onClick={() => setClosedProjectsOpen(!closedProjectsOpen)}
              >
                <ChevronDown
                  aria-hidden
                  className={cn(!catalogQuery && !closedProjectsOpen && "-rotate-90")}
                />
                {t("closedProjects")}
              </Button>
              {(catalogQuery || closedProjectsOpen) && projectList(visibleClosedProjects)}
            </section>
          )}
          {showNoProject && (
            <button
              type="button"
              data-catalog-focus="no-project"
              aria-label={`${noProject} ${countText("")}`}
              className="flex min-h-16 w-full items-center gap-3 rounded-xl border bg-card p-3 text-left"
              onClick={() => {
                restorePosition.current = rememberPosition("no-project");
                onShowTasks?.("", false);
              }}
            >
              <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-muted text-muted-foreground">
                <Inbox aria-hidden className="size-5" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-semibold">{noProject}</span>
                <span className="block text-xs tabular-nums text-muted-foreground">
                  {countText("")}
                </span>
              </span>
              <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden />
            </button>
          )}
          {!showNoProject &&
            !visibleOpenProjects.length &&
            !visibleClosedProjects.length &&
            noResults(() => setCatalogSearch(""))}
        </>
      )}
      {taskDialog && (
        <ProjectTaskDialog
          {...taskDialog}
          data={data}
          onCreated={(taskId) => setTaskDialog({ projectId: taskDialog.projectId, taskId })}
          onClose={() => setTaskDialog((current) => (current === taskDialog ? undefined : current))}
        />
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
