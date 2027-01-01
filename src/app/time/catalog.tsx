"use client";

import React, { useEffect, useMemo, useRef, useState, type DragEvent, type ReactNode } from "react";
import { useLocale, useTranslations } from "next-intl";
import {
  CalendarDays,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Flag,
  GripVertical,
  Inbox,
  MoreHorizontal,
  Plus,
  Search,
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
import { useTimeTasks, type TimeTask } from "@/hooks/use-time-tasks";
import type { TimeWorkspace } from "@/hooks/use-time-workspace";
import {
  CatalogDialog,
  mondayFor,
  type CatalogDialogState,
  type CatalogItem,
} from "./catalog-dialog";
import { ProjectTaskDialog } from "./project-task-dialog";
import { ProjectMark } from "./project-mark";
import { ProjectTaskRow, ProjectTaskRowsProvider } from "./project-task-row";
import { projectCounts, projectTree, type Branch, type Direction } from "./project-tree";
import type { LeaveInlineTask } from "./task-inline-editor";
import { achievedInGoalWeek, goalWeekRange, goalWeekStart } from "./week-goal-model";

const directionColors = [
  { fill: "bg-teal-700/[0.065] dark:bg-teal-300/10", mark: "text-teal-700 dark:text-teal-300" },
  { fill: "bg-blue-700/[0.065] dark:bg-blue-300/10", mark: "text-blue-700 dark:text-blue-300" },
  { fill: "bg-amber-700/[0.065] dark:bg-amber-300/10", mark: "text-amber-700 dark:text-amber-300" },
  { fill: "bg-rose-700/[0.065] dark:bg-rose-300/10", mark: "text-rose-700 dark:text-rose-300" },
  {
    fill: "bg-indigo-700/[0.065] dark:bg-indigo-300/10",
    mark: "text-indigo-700 dark:text-indigo-300",
  },
];
const defaultDirectionColors = [2, 0, 1, 4, 3];
type Project = Extract<CatalogItem, { kind: "project" }>;
type Goal = Extract<CatalogItem, { kind: "goal" }>;
type MenuAction = { label: string; run: () => void; mobileOnly?: boolean };
type DropZone = "before" | "after" | "inside";
type Position = { ids?: string[]; scrollTop: number; reveal?: string };
type TaskDialog = { projectId: string; directionId?: string; taskId?: string };
const closedSection = "closed-directions";

function storedBranches(key: string) {
  try {
    const values: unknown = JSON.parse(localStorage.getItem(key) ?? "[]");
    if (Array.isArray(values)) return new Set(values.filter((value) => typeof value === "string"));
  } catch {
    // Keep using the view state when browser storage is unavailable.
  }
  return new Set<string>();
}

function containsTask(branches: Branch[], id: string): boolean {
  return branches.some(
    ({ tasks, children }) => tasks.some((task) => task.id === id) || containsTask(children, id),
  );
}

function branchIds(branches: Branch[]): string[] {
  return branches.flatMap(({ direction, children }) => [direction.id, ...branchIds(children)]);
}

function isClosed(project: Project) {
  return project.status === "completed" || project.status === "canceled";
}

function RowMenu({
  name,
  actions,
  busy,
  focusId,
}: {
  name: string;
  actions: MenuAction[];
  busy: boolean;
  focusId?: string;
}) {
  const t = useTranslations("time.catalog");
  if (!actions.length) return null;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          size="icon"
          variant="ghost"
          className={cn(
            "size-11 shrink-0 sm:size-9",
            actions.every(({ mobileOnly }) => mobileOnly) && "sm:hidden",
          )}
          data-catalog-focus={focusId}
          aria-label={t("actions", { name })}
          disabled={busy}
        >
          <MoreHorizontal aria-hidden />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {actions.map(({ label, run, mobileOnly }) => (
          <DropdownMenuItem
            key={label}
            className={cn("min-h-11 sm:min-h-9", mobileOnly && "sm:hidden")}
            onSelect={run}
          >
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
  projectPath,
  inlineTaskGuard,
  onShowTasks,
  onOpenTrash,
  onOpenGoal,
}: {
  data: TimeWorkspace;
  active?: boolean;
  initialWeek?: string;
  projectPath?: { projectId: string; directionId?: string };
  inlineTaskGuard?: React.RefObject<LeaveInlineTask | null>;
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
  const [projectSearch, setProjectSearch] = useState("");
  const [closedProjectsOpen, setClosedProjectsOpen] = useState(false);
  const [showClosed, setShowClosed] = useState(false);
  const [expanded, setExpanded] = useState(new Set<string>());
  const [taskDialog, setTaskDialog] = useState<TaskDialog>();
  const [createdTask, setCreatedTask] = useState<string>();
  const surface = useRef<HTMLElement>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  const catalogPosition = useRef<Position>(null);
  const restorePosition = useRef<Position>(null);
  const openedProject = useRef<string>(null);
  const openedPath = useRef<typeof projectPath>(undefined);
  const localInlineGuard = useRef<LeaveInlineTask | null>(null);
  const taskGuard = inlineTaskGuard ?? localInlineGuard;
  const currentWeek = goalWeekStart(workspace.time_zone);
  const [week, setWeek] = useState(() => initialWeek ?? currentWeek);
  const [dialog, setDialog] = useState<CatalogDialogState>();
  const [undo, setUndo] = useState<TimeCatalogAction>();
  const [drag, setDrag] = useState<CatalogItem>();
  const [drop, setDrop] = useState<{ id: string; zone: DropZone }>();
  const busy = mutation.isPending;
  const catalogQuery = catalogSearch.trim().toLocaleLowerCase(locale);
  const projectQuery = projectSearch.trim();
  const noProject = t("noProject");
  const noDirection = t("noDirection");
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
  const tree = useMemo(
    () =>
      catalogData && projectId && tasks.data && !tasks.isError
        ? projectTree(
            catalogData.directions,
            tasks.data,
            projectId,
            projectQuery,
            showClosed,
            noDirection,
          )
        : undefined,
    [catalogData, tasks.data, tasks.isError, projectId, projectQuery, showClosed, noDirection],
  );
  const branchStorage = (id: string) => `time:projects:${workspace.id}:${me.id}:${id}:branches`;
  const currentProjectVisible = catalog.data?.projects.some(
    (item) => item.id === projectId && !item.deleted_at,
  );

  useEffect(() => {
    if (!active || !projectPath || openedPath.current === projectPath || !catalogData) return;
    const { projectId: id, directionId } = projectPath;
    if (!catalogData.projects.some((project) => project.id === id && !project.deleted_at)) return;
    openedPath.current = projectPath;
    const path = new Map(
      catalogData.directions
        .filter((direction) => direction.projectId === id && !direction.deletedAt)
        .map((direction) => [direction.id, direction]),
    );
    const next = storedBranches(`time:projects:${workspace.id}:${me.id}:${id}:branches`);
    let direction = directionId ? path.get(directionId) : undefined;
    let revealClosed = false;
    while (direction) {
      next.add(direction.id);
      revealClosed ||= direction.closed;
      direction = direction.parentId ? path.get(direction.parentId) : undefined;
    }
    if (revealClosed) next.add(closedSection);
    const navigate = () => {
      setProjectId(id);
      setProjectSearch("");
      setShowClosed(revealClosed);
      setExpanded(next);
      restorePosition.current = {
        ids: directionId ? [directionId] : [],
        scrollTop: 0,
        reveal: directionId,
      };
    };
    if (taskGuard.current) taskGuard.current(navigate);
    else navigate();
  }, [active, catalogData, me.id, projectPath, taskGuard, workspace.id]);

  function rememberPosition(id: string): Position {
    const nodes = [
      ...(surface.current?.querySelectorAll<HTMLElement>("[data-catalog-focus]") ?? []),
    ];
    const scope = nodes
      .find((node) => node.dataset.catalogFocus === id)
      ?.closest<HTMLElement>("[data-catalog-restore-scope]");
    const ids = (scope ? nodes.filter((node) => scope.contains(node)) : nodes).map(
      (node) => node.dataset.catalogFocus!,
    );
    const following = ids.splice(ids.indexOf(id) + 1);
    ids.pop();
    const candidates = [id, ...following, ...ids.reverse()];
    if (scope?.dataset.catalogRestoreScope) candidates.push(scope.dataset.catalogRestoreScope);
    return {
      ids: candidates,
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
      const target =
        row?.querySelector<HTMLElement>("[data-project-task-title]") ??
        row ??
        section.querySelector<HTMLElement>("[data-catalog-heading]")!;
      target.focus({ preventScroll: true });
      if (document.scrollingElement) document.scrollingElement.scrollTop = position.scrollTop;
      if (row?.dataset.catalogFocus === position.reveal)
        row?.scrollIntoView?.({ block: "nearest" });
    });
    return () => cancelAnimationFrame(frame);
  }, [
    active,
    projectId,
    currentProjectVisible,
    dialog,
    taskDialog,
    createdTask,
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

  function openProject(
    id: string,
    position: Position | null = rememberPosition(id),
    revealDirectionId?: string,
  ) {
    catalogPosition.current = position;
    setProjectId(id);
    setProjectSearch("");
    setShowClosed(false);
    setCreatedTask(undefined);
    const saved = storedBranches(branchStorage(id));
    if (revealDirectionId) changeExpansion(expandThrough(revealDirectionId, saved), id);
    else setExpanded(saved);
    restorePosition.current = { scrollTop: 0 };
  }

  function changeExpansion(next: Set<string>, id = projectId) {
    setExpanded(next);
    if (!id) return;
    try {
      localStorage.setItem(branchStorage(id), JSON.stringify([...next]));
    } catch {
      // The current view still keeps the expanded branches.
    }
  }

  function expandThrough(directionId: string, branches: Set<string>) {
    const next = new Set(branches);
    let direction = directionsById.get(directionId);
    while (direction) {
      next.add(direction.id);
      direction = directionsById.get(direction.parentId ?? "");
    }
    return next;
  }

  function beforeLeavingTask(run: () => void) {
    if (taskGuard.current) taskGuard.current(run);
    else run();
  }

  function toggleBranch(id: string) {
    beforeLeavingTask(() => {
      const next = new Set(expanded);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      changeExpansion(next);
    });
  }

  function openTask(next: TaskDialog, origin: string) {
    beforeLeavingTask(() => {
      restorePosition.current = rememberPosition(origin);
      setTaskDialog(next);
    });
  }

  function open(next: CatalogDialogState) {
    beforeLeavingTask(() => {
      const origin =
        "item" in next ? (next.item.id === projectId ? "project-name" : next.item.id) : next.type;
      restorePosition.current = rememberPosition(origin);
      mutation.reset();
      setDialog(next);
    });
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
  const directionSiblings = new Map<string | null, Direction[]>();
  const directionStyles = new Map<string, (typeof directionColors)[number]>();
  let defaultColor = 0;
  for (const direction of projectDirections) {
    const siblings = directionSiblings.get(direction.parentId);
    if (siblings) siblings.push(direction);
    else directionSiblings.set(direction.parentId, [direction]);
    const color =
      direction.color || defaultDirectionColors[defaultColor++ % defaultDirectionColors.length];
    directionStyles.set(direction.id, directionColors[color]);
  }
  const projectGoals = goals.filter(
    (goal) => goal.projectId === current?.id && goal.weekStart === week && !goal.deletedAt,
  );
  const goalsDone = projectGoals.filter((goal) =>
    achievedInGoalWeek(goal.completedAt ?? null, week, workspace.time_zone),
  ).length;
  const currentWritable = Boolean(member && current && editableProjects.has(current.id));
  const currentOpen = Boolean(current && !isClosed(current));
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
    switch (item.kind) {
      case "project":
        return !catalogQuery && !projectQuery;
      case "direction":
        return currentOpen && !projectQuery && !hasClosedAncestor(item, true);
      case "goal":
        return currentOpen;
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
    const actions: MenuAction[] = [];
    if (item.kind === "project" && current?.id === item.id) {
      if (onShowTasks) {
        actions.push({
          label: task("projectTasks"),
          run: () => {
            restorePosition.current = rememberPosition("project-menu");
            onShowTasks(item.id, false);
          },
        });
      }
      if (onOpenTrash)
        actions.push({
          label: t("trash"),
          run: () => openTrash("project-menu", () => onOpenTrash(week)),
          mobileOnly: true,
        });
    }
    if (!canEdit(item))
      return actions.map((action) => ({ ...action, run: () => beforeLeavingTask(action.run) }));
    const edit = { label: t("edit"), run: () => open({ type: "edit", item }) };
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
      if (!hasClosedAncestor(item, true) && currentOpen) {
        actions.push({
          label: task("newTask"),
          run: () => openTask({ projectId: item.projectId, directionId: item.id }, item.id),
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
    return actions.map((action) => ({ ...action, run: () => beforeLeavingTask(action.run) }));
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
          "relative flex min-w-0 items-center gap-2 rounded-md px-2 sm:gap-3 sm:px-3",
          item.kind === "project" && "py-1.5",
          item.kind === "direction" && directionStyles.get(item.id)?.fill,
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

  function renderTasks(rows: Branch["tasks"]) {
    if (!current || !rows.length) return null;
    return (
      <ul className="divide-y" data-catalog-restore-scope={rows[0].direction_id ?? "no-direction"}>
        {rows.map((entry) => (
          <li key={entry.id} tabIndex={-1} data-catalog-focus={entry.id}>
            <ProjectTaskRow
              data={data}
              task={entry}
              onOpen={() => openTask({ projectId: current.id, taskId: entry.id }, entry.id)}
            />
          </li>
        ))}
      </ul>
    );
  }

  function directionPath(direction: Direction) {
    const path = [direction.name];
    let ancestor = directionsById.get(direction.parentId ?? "");
    while (ancestor) {
      path.unshift(ancestor.name);
      ancestor = directionsById.get(ancestor.parentId ?? "");
    }
    return path.join(" / ");
  }

  function directionNode(branch: Branch, depth: number, detached = false): ReactNode {
    const { direction, children, tasks: directTasks } = branch;
    const siblings = directionSiblings.get(direction.parentId) ?? [];
    const name = detached ? directionPath(direction) : direction.name;
    const isExpanded = Boolean(projectQuery) || expanded.has(direction.id);
    const addTask = currentWritable && currentOpen && !hasClosedAncestor(direction, true);
    return (
      <li key={direction.id} className="min-w-0">
        {row(
          direction,
          siblings,
          <>
            <span
              aria-hidden
              className={cn(
                "size-1.5 shrink-0 rounded-full bg-current before:absolute before:start-0 before:top-1/2 before:h-4 before:w-0.5 before:-translate-y-1/2 before:rounded-full before:bg-current before:opacity-70",
                directionStyles.get(direction.id)?.mark,
              )}
            />
            {canEdit(direction) && (
              <button
                type="button"
                className="min-h-11 min-w-0 break-words text-left text-sm font-semibold hover:underline sm:min-h-9"
                onClick={() => open({ type: "edit", item: direction })}
              >
                {name}
              </button>
            )}
            <button
              type="button"
              data-catalog-focus={direction.id}
              onClick={projectQuery ? undefined : () => toggleBranch(direction.id)}
              aria-expanded={isExpanded}
              aria-label={t("toggleDirection", { name })}
              aria-disabled={Boolean(projectQuery)}
              className="flex min-h-11 min-w-0 flex-1 items-center gap-2 text-left text-sm sm:min-h-9"
            >
              {!canEdit(direction) && (
                <span className="min-w-0 break-words font-medium">{name}</span>
              )}
              <span className="tabular-nums text-muted-foreground">{directTasks.length}</span>
              <ChevronDown
                aria-hidden
                className={cn("size-3.5 shrink-0", !isExpanded && "-rotate-90")}
              />
            </button>
            {addTask && (
              <Button
                variant="ghost"
                size="icon"
                className="size-11 shrink-0 sm:size-9"
                aria-label={t("addTaskToDirection", { name })}
                onClick={() =>
                  openTask(
                    { projectId: direction.projectId, directionId: direction.id },
                    direction.id,
                  )
                }
              >
                <Plus aria-hidden />
              </Button>
            )}
          </>,
          depth,
        )}
        {isExpanded && (
          <>
            <div style={{ marginInlineStart: Math.min(depth + 1, 4) * 10 }}>
              {renderTasks(directTasks)}
            </div>
            {children.length > 0 && (
              <ul className="space-y-2 pt-2">
                {children.map((child) => directionNode(child, depth + 1))}
              </ul>
            )}
          </>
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
  const visibleBranches = tree
    ? branchIds(expanded.has(closedSection) ? [...tree.open, ...tree.closed] : tree.open)
    : [];
  const allExpanded = visibleBranches.length > 0 && visibleBranches.every((id) => expanded.has(id));
  const closedDirectionsOpen = Boolean(projectQuery) || expanded.has(closedSection);
  const visibleTaskIds = new Set(tree?.unassigned.map(({ id }) => id));
  function addVisibleTaskIds(branches: Branch[]) {
    for (const branch of branches) {
      if (!projectQuery && !expanded.has(branch.direction.id)) continue;
      branch.tasks.forEach(({ id }) => visibleTaskIds.add(id));
      addVisibleTaskIds(branch.children);
    }
  }
  if (tree) {
    addVisibleTaskIds(tree.open);
    if (closedDirectionsOpen) addVisibleTaskIds(tree.closed);
  }
  const linkedTaskTeams = new Set(
    catalog.data.teams
      .filter((link) => link.project_id === current?.id)
      .map((link) => link.team_id),
  );
  function canCreateInTaskPlacement(task: TimeTask) {
    if (
      !currentOpen ||
      !currentWritable ||
      task.project_id !== current?.id ||
      !linkedTaskTeams.has(task.team_id)
    )
      return false;
    const direction = task.direction_id ? directionsById.get(task.direction_id) : undefined;
    return (
      !task.direction_id ||
      Boolean(
        direction && direction.projectId === task.project_id && !hasClosedAncestor(direction, true),
      )
    );
  }
  const blockedParents =
    dialog?.type === "move" ? directionBranchIds(dialog.item.id) : new Set<string>();
  const targetProjects = openProjects.filter(canEdit);
  const targets = new Set(targetProjects.map((item) => item.id));
  const possibleParents = directions.filter(
    (item) =>
      targets.has(item.projectId) && !hasClosedAncestor(item, true) && !blockedParents.has(item.id),
  );

  function openTrash(focusId: "trash" | "goal-trash" | "project-menu", navigate: () => void) {
    beforeLeavingTask(() => {
      restorePosition.current = rememberPosition(focusId);
      navigate();
    });
  }

  function taskCreated(id: string, destination: string, directionId?: string, reveal = true) {
    if (!current) openProject(destination, restorePosition.current, directionId);
    else if (directionId && !projectQuery) changeExpansion(expandThrough(directionId, expanded));
    setCreatedTask(id);
    if (!reveal) return;
    const position = restorePosition.current ?? rememberPosition(id);
    restorePosition.current = {
      ids: [id, "created-task", ...(position.ids ?? [])],
      scrollTop: position.scrollTop,
      reveal: id,
    };
  }

  return (
    <section ref={surface} className="space-y-4">
      <header className={cn("flex items-center justify-between gap-2", !current && "flex-wrap")}>
        {current ? (
          <div className="flex min-w-0 flex-1 items-center gap-1 sm:gap-2">
            <Button
              variant="ghost"
              className="size-11 shrink-0 px-0 text-muted-foreground sm:-ms-2 sm:h-9 sm:w-auto sm:px-3"
              aria-label={t("back")}
              onClick={() =>
                beforeLeavingTask(() => {
                  restorePosition.current = catalogPosition.current;
                  setProjectId(undefined);
                })
              }
            >
              <ChevronLeft aria-hidden />
              <span className="hidden sm:inline">{t("projects")}</span>
            </Button>
            <ProjectMark project={current} className="hidden sm:grid" />
            <div className="relative min-w-0 flex-1">
              <h2
                tabIndex={-1}
                data-catalog-heading
                className="text-base font-semibold leading-5 tracking-tight sm:text-2xl"
              >
                {currentWritable ? (
                  <button
                    type="button"
                    data-catalog-focus="project-name"
                    className="block max-w-full text-start hover:underline after:absolute after:inset-0 after:min-h-11 sm:after:min-h-9"
                    onClick={() => open({ type: "edit", item: current })}
                  >
                    <span className="line-clamp-2 break-words sm:line-clamp-none">
                      {current.name}
                    </span>
                  </button>
                ) : (
                  <span className="line-clamp-2 break-words sm:line-clamp-none">
                    {current.name}
                  </span>
                )}
              </h2>
              <p className="mt-0.5 truncate text-xs tabular-nums text-muted-foreground">
                PRJ-{current.number} · {t(`status.${current.status}`)}
              </p>
            </div>
          </div>
        ) : (
          <h2 tabIndex={-1} data-catalog-heading className="text-xl font-semibold tracking-tight">
            {t("projects")}{" "}
            <span className="align-middle text-sm tabular-nums text-muted-foreground">
              {activeProjects.length}
            </span>
          </h2>
        )}
        <div className="ms-auto flex shrink-0 items-center gap-0.5 sm:gap-1">
          {onOpenTrash && (
            <Button
              variant="outline"
              aria-label={t("trash")}
              title={t("trash")}
              size="icon"
              className={cn("size-11 sm:size-9", current && "hidden sm:inline-flex")}
              data-catalog-focus="trash"
              onClick={() => openTrash("trash", () => onOpenTrash(week))}
            >
              <Trash2 aria-hidden />
            </Button>
          )}
          {current ? (
            <>
              {currentWritable && currentOpen && (
                <Button
                  className="size-11 px-0 sm:h-9 sm:w-auto sm:px-4"
                  aria-label={task("newTask")}
                  title={task("newTask")}
                  data-catalog-focus="create-task"
                  onClick={() => openTask({ projectId: current.id }, "create-task")}
                >
                  <Plus aria-hidden />
                  <span className="hidden sm:inline">{task("newTask")}</span>
                </Button>
              )}
              <RowMenu
                name={current.name}
                actions={menu(current, canReorder(current) ? activeProjects : undefined)}
                busy={busy}
                focusId="project-menu"
              />
            </>
          ) : (
            member &&
            joined.length > 0 && (
              <Button
                className="min-h-11"
                data-catalog-focus="createProject"
                onClick={() => open({ type: "createProject" })}
              >
                <Plus aria-hidden />
                {t("newProject")}
              </Button>
            )
          )}
        </div>
      </header>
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
          <section
            aria-label={t("weeklyGoals")}
            className="min-w-0 rounded-xl border bg-card p-2 sm:space-y-2 sm:p-3"
          >
            <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center sm:grid-cols-[minmax(0,1fr)_auto_auto] sm:gap-1">
              <div className="flex min-w-0 items-center gap-2 ps-2 text-sm font-semibold sm:ps-0">
                <h3
                  tabIndex={-1}
                  data-catalog-focus="goal-heading"
                  className="flex items-center gap-2"
                >
                  <Flag className="size-4 text-muted-foreground" aria-hidden />
                  {t("weeklyGoals")}
                </h3>
                {projectGoals.length > 0 && (
                  <progress
                    className="sr-only"
                    aria-label={agenda("goalCountProgress", {
                      done: goalsDone,
                      total: projectGoals.length,
                    })}
                    value={goalsDone}
                    max={projectGoals.length}
                  />
                )}
                <span
                  aria-hidden={projectGoals.length > 0}
                  className="tabular-nums text-muted-foreground"
                >
                  {goalsDone}/{projectGoals.length}
                </span>
              </div>
              <div className="col-span-2 row-start-2 grid min-w-0 grid-cols-[auto_minmax(0,1fr)_auto] items-center sm:col-span-1 sm:col-start-2 sm:row-start-1 sm:flex sm:gap-0.5">
                <Button
                  variant="ghost"
                  size="icon"
                  className="size-11 shrink-0 sm:size-9"
                  aria-label={t("previousWeek")}
                  onClick={() => setWeek(mondayFor(week, -7))}
                >
                  <ChevronLeft aria-hidden />
                </Button>
                <div className="relative flex min-h-11 min-w-0 items-center justify-center gap-1.5 px-1 text-sm font-medium tabular-nums sm:min-h-9">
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
                  className="size-11 shrink-0 sm:size-9"
                  aria-label={t("nextWeek")}
                  onClick={() => setWeek(mondayFor(week, 7))}
                >
                  <ChevronRight aria-hidden />
                </Button>
                {week !== currentWeek && (
                  <Button
                    variant="ghost"
                    size="sm"
                    className="col-span-3 min-h-11 justify-self-center sm:min-h-9"
                    onClick={() => setWeek(currentWeek)}
                  >
                    {agenda("currentWeek")}
                  </Button>
                )}
              </div>
              <div className="col-start-2 row-start-1 flex items-center justify-end sm:col-start-3">
                {currentWritable && currentOpen && (
                  <Button
                    variant="ghost"
                    size="icon"
                    className="size-11 shrink-0 text-teal-700 sm:size-9 dark:text-teal-400"
                    aria-label={t("newGoal")}
                    title={t("newGoal")}
                    data-catalog-focus="createGoal"
                    onClick={() =>
                      open({ type: "createGoal", projectId: current.id, weekStart: week })
                    }
                  >
                    <Plus aria-hidden />
                  </Button>
                )}
                {onOpenTrash && (
                  <Button
                    variant="ghost"
                    size="icon"
                    className="size-11 shrink-0 text-muted-foreground sm:size-9"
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
            {projectGoals.length ? (
              <ul className="divide-y" data-catalog-restore-scope="goal-heading">
                {projectGoals.map((goal) => (
                  <li key={goal.id}>
                    {row(
                      goal,
                      projectGoals,
                      <div className="flex min-h-9 min-w-0 flex-1 items-center gap-1 text-sm font-medium sm:gap-2">
                        <label className="grid size-11 shrink-0 place-items-center sm:size-7">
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
                        </label>
                        {onOpenGoal ? (
                          <button
                            type="button"
                            className="min-h-11 min-w-0 flex-1 break-words rounded text-left hover:underline focus-visible:outline-2 focus-visible:outline-ring sm:min-h-9"
                            data-catalog-focus={goal.id}
                            onClick={() =>
                              beforeLeavingTask(() => {
                                restorePosition.current = rememberPosition(goal.id);
                                onOpenGoal(goal.id, week, current.id);
                              })
                            }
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
              <div className="flex flex-wrap items-center justify-between gap-2 px-2 text-sm text-muted-foreground sm:px-0">
                <p>{t(currentWritable && currentOpen ? "goalPrompt" : "emptyGoals")}</p>
                {currentWritable && currentOpen && (
                  <Button
                    variant="ghost"
                    size="sm"
                    className="min-h-11 sm:min-h-9"
                    onClick={() =>
                      open({ type: "createGoal", projectId: current.id, weekStart: week })
                    }
                  >
                    {t("addGoal")}
                  </Button>
                )}
              </div>
            )}
          </section>
          <ProjectTaskRowsProvider
            data={data}
            active={active}
            leaveGuard={taskGuard}
            visibleTaskIds={visibleTaskIds}
            canCreateInPlacement={canCreateInTaskPlacement}
            onCreated={(created, continuing) =>
              taskCreated(created.id, current.id, created.direction_id ?? undefined, !continuing)
            }
          >
            <section
              data-project-task-list
              aria-label={t("directions")}
              className="min-w-0 space-y-3"
            >
              <div className="flex flex-wrap items-center gap-2 [&>div:first-child]:basis-full sm:[&>div:first-child]:basis-auto">
                {searchField(
                  projectSearch,
                  (value) => beforeLeavingTask(() => setProjectSearch(value)),
                  t("findTaskOrDirection"),
                )}
                <Button
                  variant="outline"
                  className="min-h-11 px-3 text-xs sm:min-h-9 sm:text-sm"
                  disabled={Boolean(projectQuery) || !visibleBranches.length}
                  onClick={() =>
                    beforeLeavingTask(() => {
                      const next = new Set(expanded);
                      for (const id of visibleBranches) {
                        if (allExpanded) next.delete(id);
                        else next.add(id);
                      }
                      changeExpansion(next);
                    })
                  }
                >
                  {t(allExpanded ? "collapseAll" : "expandAll")}
                </Button>
                <label className="flex min-h-11 cursor-pointer items-center gap-2 text-xs font-medium sm:min-h-9 sm:text-sm">
                  {t("showClosed")}
                  <input
                    type="checkbox"
                    role="switch"
                    className="peer sr-only"
                    checked={showClosed}
                    onChange={(event) => {
                      const checked = event.target.checked;
                      beforeLeavingTask(() => setShowClosed(checked));
                    }}
                  />
                  <span
                    aria-hidden
                    className="relative h-5 w-9 shrink-0 rounded-full bg-muted-foreground/30 peer-checked:bg-teal-700 peer-focus-visible:outline peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-ring dark:peer-checked:bg-teal-600"
                  >
                    <span
                      className={cn(
                        "absolute start-0.5 top-0.5 size-4 rounded-full bg-white shadow-sm",
                        showClosed && "translate-x-4",
                      )}
                    />
                  </span>
                </label>
              </div>
              {tasks.isError && (
                <div role="alert" className="flex flex-wrap items-center gap-2 text-sm">
                  {t("taskLoadError")}{" "}
                  <Button variant="outline" onClick={() => void tasks.refetch()}>
                    {common("retry")}
                  </Button>
                </div>
              )}
              {!tree && !tasks.isError && (
                <p role="status" className="text-sm text-muted-foreground">
                  {common("loading")}
                </p>
              )}
              {tree && (
                <>
                  {projectQuery &&
                    !tree.open.length &&
                    !tree.closed.length &&
                    !tree.showUnassigned &&
                    noResults(() => beforeLeavingTask(() => setProjectSearch("")))}
                  {tree.open.length > 0 && (
                    <ul className="space-y-2">
                      {tree.open.map((branch) => directionNode(branch, 0))}
                    </ul>
                  )}
                  {tree.showUnassigned && (
                    <section className="space-y-1">
                      <h3
                        tabIndex={-1}
                        data-catalog-focus="no-direction"
                        className="px-2 pt-2 text-sm font-semibold"
                      >
                        {noDirection}{" "}
                        <span className="tabular-nums text-muted-foreground">
                          {tree.unassigned.length}
                        </span>
                      </h3>
                      {renderTasks(tree.unassigned)}
                    </section>
                  )}
                  {currentWritable && currentOpen && (
                    <Button
                      variant="outline"
                      className="min-h-11 w-full justify-start"
                      data-catalog-focus="createDirection"
                      onClick={() => open({ type: "createDirection", projectId: current.id })}
                    >
                      <Plus aria-hidden />
                      {t("newDirection")}
                    </Button>
                  )}
                  {tree.closed.length > 0 && (
                    <section>
                      <Button
                        variant="ghost"
                        className="min-h-11"
                        aria-expanded={closedDirectionsOpen}
                        disabled={Boolean(projectQuery)}
                        onClick={() => toggleBranch(closedSection)}
                      >
                        <ChevronDown
                          aria-hidden
                          className={cn(!closedDirectionsOpen && "-rotate-90")}
                        />
                        {t("closedDirections")}
                        <span className="tabular-nums text-muted-foreground">
                          {tree.closed.length}
                        </span>
                      </Button>
                      {closedDirectionsOpen && (
                        <ul className="space-y-2">
                          {tree.closed.map((branch) => directionNode(branch, 0, true))}
                        </ul>
                      )}
                    </section>
                  )}
                  {createdTask &&
                    !tree.unassigned.some((entry) => entry.id === createdTask) &&
                    !containsTask([...tree.open, ...tree.closed], createdTask) && (
                      <div
                        role="status"
                        className="flex items-center gap-2 rounded-lg border px-3 py-1 text-sm"
                      >
                        {t("createdHidden")}
                        <Button
                          variant="ghost"
                          size="sm"
                          data-catalog-focus="created-task"
                          onClick={() =>
                            openTask({ projectId: current.id, taskId: createdTask }, "created-task")
                          }
                        >
                          {t("openTask")}
                        </Button>
                      </div>
                    )}
                </>
              )}
            </section>
          </ProjectTaskRowsProvider>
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
          key={
            taskDialog.taskId ?? `create:${taskDialog.projectId}:${taskDialog.directionId ?? ""}`
          }
          {...taskDialog}
          data={data}
          onClose={() => setTaskDialog(undefined)}
          onCreated={(id, directionId) => taskCreated(id, taskDialog.projectId, directionId)}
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
