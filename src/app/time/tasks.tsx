"use client";

import React, { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useLocale, useTranslations } from "next-intl";
import {
  CheckCircle2,
  Circle,
  CircleX,
  Folder,
  GitBranch,
  List,
  Plus,
  Tags,
  User,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { SelectItem } from "@/components/ui/select";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { TimeCatalogError, useTimeCatalog } from "@/hooks/use-time-catalog";
import {
  useTimeTaskFeatureMutation,
  useTimeTaskFeatures,
  type TaskFeatureAction,
  type TaskFeatures,
  type TaskLabel,
} from "@/hooks/use-time-task-features";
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
import { useTimeTaskBatch, type TaskBatchAction } from "@/hooks/use-time-task-batch";
import type { TimeWorkspace } from "@/hooks/use-time-workspace";
import { cn } from "@/lib/utils";
import { TaskCard, TaskCreateDialog, useTaskOffline, type TaskCreateContext } from "./task-dialog";
import type { TaskDescriptionDraft } from "./task-description";
import {
  aliasesByTask,
  availableTaskDirections,
  buildTaskSections,
  isClosedTask,
  localDay,
  localizedState,
  taskByReference,
  taskGroups,
  taskChildren,
  taskDepth,
  taskDescendants,
  taskDirectionPath,
  taskIdentifier,
  taskSorts,
  type TaskDueFilter,
  type TaskGroup,
  type TaskSort,
  type TaskView,
} from "./task-views";
import { TaskLabelChip, TaskLabelManager, TaskLabels } from "./task-labels";
import { TaskRowMenu } from "./task-row-menu";
import { TaskDueDateFilter, TaskFilterSelect, TaskFilters, TaskQuickViews } from "./task-filters";
import { TaskDate } from "./task-date";
import { TaskGoalDialog, TaskWeekPanel, taskCanJoinGoal, type OpenTaskGoal } from "./task-week";
import { WeekPlanEditor, type PlanEditorTarget } from "./week-plan-editor";
import { weekDates } from "./week-plan-model";
import { WeekRepeatEditor, type RepeatTarget } from "./week-repeat-editor";
import { TaskParentPicker, TaskRelations, type TaskLinkChoice } from "./task-relations";
import { TaskTransitionDialog, taskTransitionIntent, type TaskTransition } from "./task-transition";
import { TaskBatchDialog, type TaskBatchIntent } from "./task-batch-dialog";
import { TaskBatchFailure, TaskBatchFeedback, useTaskBatchFeedback } from "./task-batch-feedback";
import { TaskBatchBar, TaskSelectionBox, useTaskListSelection } from "./task-list-batch";
import { TaskSortHandle, TaskSortPreview, useTaskSortDrag } from "./task-sort-drag";
import { orderTaskDrop, taskDropZone } from "./task-sort-model";
import { TrackingAddTimeButton } from "./tracking-entry";
import { TrackingTaskPanel } from "./tracking-records";
import { useTrackingTimer } from "./tracking-timer";
import {
  TaskListToday,
  TaskRowActual,
  TaskRowSchedule,
  TaskRowTimer,
  TaskTimingProvider,
  useTaskFocus,
} from "./task-timing";
import { TaskInlineEditor, TaskInlinePrompt } from "./task-inline-editor";
import { ProjectMark } from "./project-mark";

type ProjectContext = { id: string; create: boolean; directionId?: string };
type TaskOverlay = { taskId: string; onClose: () => void; edit?: boolean };
type InlineTaskEdit = {
  taskId: string;
  kind: "rename" | "sibling" | "subtask";
  title: string;
  original: string;
  revision: number;
  requestId: string;
};
export type TaskListSettings = {
  view: TaskView;
  group?: TaskGroup;
  sort: TaskSort;
  search: string;
  teamFilter: string;
  projectFilter: string;
  directionFilter: string;
  stateFilter: string;
  assigneeFilter: string;
  priorityFilter: string;
  labelFilter: string;
  due?: TaskDueFilter;
};
const sevenDays = 7 * 24 * 60 * 60 * 1000;

function accessDenied(error: unknown) {
  return (
    (error instanceof TimeTaskError || error instanceof TimeCatalogError) && error.code === "42501"
  );
}

function subscribeTaskGrouping(onChange: () => void) {
  window.addEventListener("storage", onChange);
  return () => window.removeEventListener("storage", onChange);
}

function rememberedGrouping(key: string): TaskGroup {
  try {
    const saved = localStorage.getItem(key);
    return taskGroups.find((group) => group === saved) ?? "project";
  } catch {
    return "project";
  }
}

export function TimeTasks({
  data,
  projectContext,
  mainListState,
  features,
  batch,
  onOpenTrash,
  onOpenGoal,
  onOpenProjectPath,
  planning = false,
  taskOverlay,
}: {
  data: TimeWorkspace;
  projectContext?: ProjectContext;
  mainListState?: [
    TaskListSettings | undefined,
    React.Dispatch<React.SetStateAction<TaskListSettings | undefined>>,
  ];
  features?: TaskFeatures;
  batch?: ReturnType<typeof useTimeTaskBatch>;
  onOpenTrash?: () => void;
  onOpenGoal?: OpenTaskGoal;
  onOpenProjectPath?: (projectId: string, directionId?: string) => void;
  planning?: boolean;
  taskOverlay?: TaskOverlay;
}) {
  const tracking = useTrackingTimer();
  const taskFocus = useTaskFocus();
  const trackingText = useTranslations("time.tracking");
  const t = useTranslations("time.task");
  const bt = useTranslations("time.batch");
  const weekText = useTranslations("time.taskWeek");
  const repeatText = useTranslations("time.repeat");
  const common = useTranslations("common");
  const locale = useLocale();
  const workspaceId = data.workspace.id;
  const query = useTimeTasks(workspaceId);
  const catalog = useTimeCatalog(workspaceId);
  const mutation = useTimeTaskMutation(workspaceId);
  const batchFeedback = useTaskBatchFeedback(batch);
  const selection = useTaskListSelection();
  const [batchIntent, setBatchIntent] = useState<TaskBatchIntent>();
  const [phoneSorting, setPhoneSorting] = useState(false);
  const drag = useTaskSortDrag({ resolveDrop, commitDrop });
  const offline = useTaskOffline();
  const scopeProjectId =
    projectContext && !projectContext.create ? projectContext.id || null : undefined;
  const scoped = scopeProjectId !== undefined;
  const noProject = scopeProjectId === null;
  const groupingKey = `time.task-group:${workspaceId}:${data.me.id}`;
  const rememberedGroup = useSyncExternalStore(
    subscribeTaskGrouping,
    () => rememberedGrouping(groupingKey),
    () => "project" as const,
  );
  const [localList, setLocalList] = useState<TaskListSettings>({
    view: noProject ? "noProject" : scoped ? "all" : "active",
    sort: "order",
    search: "",
    teamFilter: "",
    projectFilter: projectContext?.id ?? "",
    directionFilter: projectContext?.directionId ?? "",
    stateFilter: "",
    assigneeFilter: "",
    priorityFilter: "",
    labelFilter: "",
  });
  const list = mainListState?.[0] ?? localList;
  const {
    view,
    group = rememberedGroup,
    sort,
    search,
    teamFilter,
    directionFilter,
    stateFilter,
    assigneeFilter,
    priorityFilter,
    labelFilter,
    due,
  } = list;
  const projectFilter = scoped ? (scopeProjectId ?? "") : list.projectFilter;
  function updateList(patch: Partial<TaskListSettings>, after?: () => void) {
    beforeLeavingInline(() => {
      selection.clear();
      const update = (current: TaskListSettings | undefined) => ({
        ...(current ?? list),
        ...patch,
      });
      if (mainListState) mainListState[1](update);
      else setLocalList(update);
      after?.();
    });
  }
  function changeGrouping(group: TaskGroup) {
    updateList({ group }, () => {
      if (scoped) return;
      try {
        localStorage.setItem(groupingKey, group);
      } catch {
        /* Browser storage is optional. */
      }
    });
  }
  const [lastTeam, setLastTeam] = useState(data.settings.default_team_id);
  const [selectedId, setSelectedId] = useState(taskOverlay?.taskId);
  const taskOrigin = useRef<HTMLElement | null>(null);
  const revealedTaskNotice = useRef<string>(undefined);
  const [inlineEdit, setInlineEdit] = useState<InlineTaskEdit>();
  const [inlineExit, setInlineExit] = useState<{ run: () => void }>();
  const [planTarget, setPlanTarget] = useState<PlanEditorTarget>();
  const [repeatTarget, setRepeatTarget] = useState<RepeatTarget>();
  const [goalTasks, setGoalTasks] = useState<TimeTask[]>();
  const [notice, setNotice] = useState<string>();
  const [closedNotice, setClosedNotice] = useState(false);
  const [completionId, setCompletionId] = useState<string>();
  const descriptionDrafts = useRef(new Map<string, TaskDescriptionDraft>());
  const [managingLabels, setManagingLabels] = useState(false);
  const [movingTask, setMovingTask] = useState<TimeTask>();
  const [transition, setTransition] = useState<TaskTransition>();
  const [create, setCreate] = useState<TaskCreateContext | undefined>(
    projectContext?.create
      ? { projectId: projectContext.id, directionId: projectContext.directionId }
      : undefined,
  );
  const detail = useTimeTaskDetail(workspaceId, selectedId);
  useEffect(() => {
    if (!notice || create || selectedId || inlineEdit || revealedTaskNotice.current === notice)
      return;
    const frame = requestAnimationFrame(() => {
      const row = [...document.querySelectorAll<HTMLButtonElement>("[data-task-row-title]")].find(
        (button) => button.dataset.taskRowTitle === notice,
      );
      if (row) {
        revealedTaskNotice.current = notice;
        row.focus({ preventScroll: true });
        row.scrollIntoView?.({ block: "nearest" });
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [notice, create, selectedId, inlineEdit]);
  const overlayCreationProjectId = taskOverlay && (create?.parent?.project_id ?? create?.projectId);
  const reference = useTimeTaskReference(workspaceId, search);
  const busy =
    mutation.isPending ||
    Boolean(features?.mutation.isPending) ||
    Boolean(batch?.isPending) ||
    batchFeedback.applying;
  const canWrite = data.me.kind === "human" && ["member", "admin", "owner"].includes(data.me.role);

  async function saveFeature(action: TaskFeatureAction) {
    if (!features || !navigator.onLine) return false;
    try {
      await features.mutation.mutateAsync(action);
      if (action.type === "undoCompletion") {
        setCompletionId(undefined);
        setClosedNotice(false);
      }
      return true;
    } catch {
      return false;
    }
  }

  function selectTask(id?: string) {
    if (!id && taskOverlay) {
      taskOverlay.onClose();
      return;
    }
    beforeLeavingInline(() => {
      if (id && !selectedId && document.activeElement instanceof HTMLElement) {
        taskOrigin.current = document.activeElement;
      } else if (!id && taskOrigin.current) {
        const element = taskOrigin.current;
        requestAnimationFrame(() => {
          if (element.isConnected) element.focus({ preventScroll: true });
        });
      }
      mutation.reset();
      features?.mutation.reset();
      setSelectedId(id);
    });
  }

  async function save(action: TimeTaskAction) {
    try {
      const request =
        action.type === "create" && (action.fields?.project_id || create?.parent?.project_id)
          ? { ...action, requireLinkedProjectTeam: true }
          : action;
      const id = await mutation.mutateAsync(request);
      if (action.type === "create") {
        setLastTeam(action.teamId);
        setNotice(id || undefined);
        setSelectedId((selected) => action.fields?.parent_task_id || selected);
      } else if (action.patch.state_id) {
        setClosedNotice(isClosedTask(stateById.get(action.patch.state_id)));
      }
      return true;
    } catch {
      return false;
    }
  }

  const badRead = query.isError || catalog.isError;
  const failedRead =
    (badRead && (!query.data || !catalog.data)) ||
    accessDenied(query.error) ||
    accessDenied(catalog.error);
  function retryRead() {
    void query.refetch();
    void catalog.refetch();
  }
  if (taskOverlay && (failedRead || !query.data || !catalog.data))
    return (
      <TaskUnavailableSheet
        title={failedRead ? t("loadError") : common("loading")}
        onClose={taskOverlay.onClose}
        onRetry={failedRead && !offline ? retryRead : undefined}
      />
    );
  if (failedRead)
    return (
      <div className="space-y-3 rounded-xl border p-5">
        <p role="alert">{t("loadError")}</p>
        <Button variant="outline" disabled={offline} onClick={retryRead}>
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
  const projectTeamLinks = catalog.data.teams;
  const editableProjects = new Set(
    projectTeamLinks
      .filter((team) => activeTeamIds.has(team.team_id))
      .map((team) => team.project_id),
  );
  const createProjects = projects.filter(
    (project) =>
      editableProjects.has(project.id) && !["completed", "canceled"].includes(project.status),
  );
  const aliases = aliasesByTask(identifiers);
  const taskById = new Map(tasks.map((task) => [task.id, task]));
  const childrenById = taskChildren(tasks);
  const readyFeatures =
    features && !features.query.isError && features.query.data
      ? { data: features.query.data, mutation: features.mutation }
      : undefined;
  const featureData = readyFeatures?.data;
  const featureReady = !features || Boolean(featureData);
  const inactiveGroups = new Set(
    featureData?.labels
      .filter((label) => label.is_group && label.archived_at)
      .map((label) => label.id),
  );
  const labelsById = new Map(
    featureData?.labels
      .filter(
        (label) =>
          !label.archived_at && !label.is_group && !inactiveGroups.has(label.parent_label_id ?? ""),
      )
      .map((label) => [label.id, label]),
  );
  const activeLabelFilter = labelsById.has(labelFilter) ? labelFilter : "";
  const labelsByTask = new Map<string, Set<string>>();
  featureData?.assignments.forEach((binding) => {
    const assigned = labelsByTask.get(binding.task_id) ?? new Set<string>();
    assigned.add(binding.label_id);
    labelsByTask.set(binding.task_id, assigned);
  });
  const blockersByTask = new Map<string, TimeTask[]>();
  featureData?.relations.forEach((relation) => {
    const blocker = taskById.get(relation.task_id);
    if (
      relation.type !== "blocks" ||
      !blocker ||
      blocker.archived_at ||
      isClosedTask(stateById.get(blocker.state_id))
    )
      return;
    const blockers = blockersByTask.get(relation.related_task_id) ?? [];
    blockers.push(blocker);
    blockersByTask.set(relation.related_task_id, blockers);
  });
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
        (!state.is_duplicate_state || state.id === current) &&
        (state.type !== "triage" ||
          settingsById.get(teamId)?.triage_enabled ||
          state.id === current),
    );
  const projectName = (id: string | null) =>
    id ? (projectById.get(id)?.name ?? t("unavailableProject")) : t("noProject");
  const directionName = (id: string | null) =>
    id ? (directionById.get(id)?.name ?? t("unavailableDirection")) : t("noDirection");
  const directionPath = (id: string | null) => taskDirectionPath(id, directionById);
  const assigneeName = (id: string | null) =>
    id ? (peopleById.get(id)?.display_name ?? t("unavailableMember")) : t("unassigned");
  const today = localDay(new Date(), data.settings.time_zone ?? data.workspace.time_zone);
  const monday = weekDates(localDay(new Date(), data.workspace.time_zone))[0];
  const recent = Date.now() - sevenDays;
  const error =
    mutation.error instanceof TimeTaskError && mutation.error.code === "PT409"
      ? t("stale")
      : mutation.isError
        ? t("saveError")
        : null;
  const action = mutation.variables;
  function taskError(id: string) {
    switch (action?.type) {
      case "update":
        return action.id === id ? error : null;
      case "create":
        return null;
      default:
        return error;
    }
  }
  const featureError =
    features?.mutation.error instanceof TimeTaskError && features.mutation.error.code === "PT409"
      ? t("featureStale")
      : features?.mutation.isError
        ? t("featureSaveError")
        : null;
  const workspaceAdmin = ["owner", "admin"].includes(data.me.role);
  const labelScopes = activeTeams.filter(
    (team) =>
      workspaceAdmin ||
      data.links.some(
        (link) =>
          link.team_id === team.id &&
          link.member_id === data.me.id &&
          link.team_role === "team_admin",
      ),
  );
  const scopes = [
    ...(workspaceAdmin ? [{ id: "", name: t("workspaceLabels") }] : []),
    ...labelScopes,
  ];
  const openDirections = availableTaskDirections(directions, directionById);
  const openDirectionIds = new Set(openDirections.map((direction) => direction.id));
  const openProjectIds = new Set(createProjects.map((project) => project.id));
  const writableTeam = (task: TimeTask) => canWrite && activeTeamIds.has(task.team_id);
  const writableTask = (task: TimeTask) => writableTeam(task) && !task.archived_at;
  const canSchedule = (task: TimeTask) =>
    writableTask(task) &&
    !task.completed_at &&
    !task.canceled_at &&
    !isClosedTask(stateById.get(task.state_id));
  const writablePlacement = (task: TimeTask) =>
    writableTask(task) &&
    (!task.project_id || openProjectIds.has(task.project_id)) &&
    (!task.direction_id || openDirectionIds.has(task.direction_id));
  const maxDepth = (task: TimeTask) => settingsById.get(task.team_id)?.subtask_max_depth ?? 1;
  const canAddSubtask = (task: TimeTask) =>
    writablePlacement(task) && taskDepth(task, taskById) < maxDepth(task);
  const linkChoices: TaskLinkChoice[] = featureData
    ? tasks.map((task) => ({
        task,
        identifier: shownId(task),
        aliases: aliases.get(task.id)?.map((item) => item.identifier) ?? [],
        editable: writableTask(task),
        context: [
          teamById.get(task.team_id)?.name,
          projectName(task.project_id),
          task.direction_id && directionName(task.direction_id),
        ]
          .filter(Boolean)
          .join(" · "),
      }))
    : [];

  function taskLabels(taskId: string) {
    const assigned = labelsByTask.get(taskId);
    return assigned
      ? Array.from(assigned, (id) => labelsById.get(id)).filter((label) => label !== undefined)
      : [];
  }

  function labelScope(label: TaskLabel) {
    return label.team_id ? (teamById.get(label.team_id)?.name ?? t("team")) : t("workspaceLabels");
  }

  function familyStatus(taskId: string) {
    const family = taskDescendants(taskId, childrenById).filter((task) => !task.archived_at);
    const open = family.filter((task) => !isClosedTask(stateById.get(task.state_id)));
    return { family, open, closed: family.length - open.length };
  }

  async function applyTransition(intent: TaskTransition, mode?: "parent" | "all") {
    const { task, state } = intent;
    if (!features || !isClosedTask(state) || stateById.get(task.state_id)?.type === state.type) {
      return save({
        type: "update",
        id: task.id,
        revision: task.revision,
        patch: { state_id: state.id },
      });
    }
    try {
      const completion = await features.mutation.mutateAsync({
        type: "complete",
        taskId: task.id,
        revision: task.revision,
        stateId: state.id,
        mode,
      });
      setCompletionId(completion ?? undefined);
      setClosedNotice(true);
      return true;
    } catch (error) {
      if (error instanceof TimeTaskError && error.code === "PT422")
        setTransition({ ...intent, family: true });
      return false;
    }
  }

  function requestTransition(task: TimeTask, stateId: string) {
    const state = stateById.get(stateId);
    if (!state || !featureReady || busy || !navigator.onLine) return;
    if (!features) {
      void save({
        type: "update",
        id: task.id,
        revision: task.revision,
        patch: { state_id: state.id },
      });
      return;
    }
    features.mutation.reset();
    const intent = taskTransitionIntent({
      task,
      state,
      current: stateById.get(task.state_id),
      openSubtasks: familyStatus(task.id).open,
      policy: settingsById.get(task.team_id)?.subtask_close_policy ?? "ask",
      blockersFor: (item) =>
        (blockersByTask.get(item.id) ?? []).map(
          (blocker) => `${shownId(blocker)} · ${blocker.title}`,
        ),
    });
    if (intent.family || intent.blockers.length) setTransition(intent);
    else void applyTransition(intent);
  }

  const buildSections = () =>
    buildTaskSections(
      tasks,
      {
        view,
        group,
        sort,
        search,
        teamId: teamFilter,
        projectId: projectFilter,
        scopeProjectId,
        directionId: directionFilter,
        stateId: stateFilter,
        assigneeId: assigneeFilter,
        priority: priorityFilter,
        labelId: activeLabelFilter || undefined,
        due,
        keepFamilies: true,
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
        directionPath,
        assigneeName,
        unknownState: t("unknownStatus"),
        labelsByTask,
        blocked: new Set(blockersByTask.keys()),
      },
    );
  const sections = taskOverlay ? [] : buildSections();
  const visible = sections.flatMap((section) => section.tasks);
  const foundByReference =
    scoped || taskOverlay || reference.isError
      ? undefined
      : taskByReference(tasks, search, locale, { identifier: shownId, aliases }, reference.data);
  const outsideResults =
    foundByReference && !visible.some((task) => task.id === foundByReference.id)
      ? foundByReference
      : undefined;
  const selectable = visible.filter(writableTeam);
  const targets = selection
    .items(selectable)
    .map((item) => batchTarget(taskById.get(item.task_id)!, item.revision));
  const sortable = Boolean(batch) && sort === "order" && !busy && !offline;
  const sortLanes = new Map<string, TimeTask[]>();
  const orderScope = (task: TimeTask, section: string) =>
    JSON.stringify([
      section,
      task.team_id,
      task.project_id,
      task.direction_id,
      task.parent_task_id,
    ]);
  type SortableTask = { task: TimeTask; lane: TimeTask[] };
  const laneById = new Map<string, SortableTask>();
  for (const section of sections) {
    for (const task of section.tasks) {
      if (!writablePlacement(task)) continue;
      const key = orderScope(task, section.id);
      const lane = sortLanes.get(key) ?? [];
      lane.push(task);
      sortLanes.set(key, lane);
      laneById.set(task.id, { task, lane });
    }
  }
  const visibleIndex = new Map(visible.map((row, index) => [row.id, index]));
  const listedTask = tasks.find((task) => task.id === selectedId);
  const liveDetail = detail.data;
  const selected =
    listedTask && liveDetail?.id === listedTask.id && liveDetail.revision >= listedTask.revision
      ? {
          ...listedTask,
          revision: liveDetail.revision,
          title: liveDetail.title,
          state_id: liveDetail.state_id,
          team_id: liveDetail.team_id ?? listedTask.team_id,
          project_id:
            liveDetail.project_id === undefined ? listedTask.project_id : liveDetail.project_id,
          direction_id:
            liveDetail.direction_id === undefined
              ? listedTask.direction_id
              : liveDetail.direction_id,
          parent_task_id:
            liveDetail.parent_task_id === undefined
              ? listedTask.parent_task_id
              : liveDetail.parent_task_id,
        }
      : listedTask;
  const parent = selected && tasks.find((task) => task.id === selected.parent_task_id);
  const projectScope = projectFilter && projectById.get(projectFilter);

  function batchTarget(task: TimeTask, revision = task.revision) {
    return { task_id: task.id, title: task.title, identifier: shownId(task), revision };
  }

  function beginEdit(intent: TaskBatchIntent) {
    batchFeedback.setError(undefined);
    setBatchIntent(intent);
  }

  function reposition(source: TimeTask, target: TimeTask, zone: "before" | "after") {
    const change = orderTaskDrop(tasks, source, target, zone);
    if (!change) return;
    return batchFeedback.apply(
      change.items.map((item) => batchTarget(taskById.get(item.task_id)!, item.revision)),
      change.action,
    );
  }

  function withDragRows<Result>(
    sourceId: string,
    targetId: string,
    applyToRows: (source: SortableTask, target: SortableTask) => Result,
  ) {
    if (!sortable || !navigator.onLine || sourceId === targetId) return;
    const source = laneById.get(sourceId);
    const target = laneById.get(targetId);
    if (!source || !target || source.task.team_id !== target.task.team_id) return;
    return applyToRows(source, target);
  }

  function resolveDrop(sourceId: string, targetId: string, y: number, rect: DOMRect) {
    return withDragRows(
      sourceId,
      targetId,
      ({ task: source, lane: sourceLane }, { task: target, lane: targetLane }) => {
        const canNest = parentChoices(source).some((item) => item.task.id === targetId);
        const zone = taskDropZone(y, rect.top, rect.height, canNest);
        if (zone === "inside") return { id: targetId, markerId: targetId, zone };
        if (sourceLane === targetLane) {
          let markerId = targetId;
          if (zone === "after") {
            const descendants = new Set(
              taskDescendants(targetId, childrenById).map((task) => task.id),
            );
            for (let index = visibleIndex.get(targetId)! + 1; index < visible.length; index++) {
              if (!descendants.has(visible[index].id)) break;
              markerId = visible[index].id;
            }
          }
          return { id: targetId, markerId, zone };
        }
        if (
          source.project_id === target.project_id &&
          source.direction_id === target.direction_id
        ) {
          if (source.parent_task_id && !target.parent_task_id)
            return { id: targetId, markerId: targetId, zone: "topLevel" as const };
          return;
        }
        if (!source.parent_task_id)
          return { id: targetId, markerId: targetId, zone: "move" as const };
      },
    );
  }

  function commitDrop(
    sourceId: string,
    { id, zone }: { id: string; zone: ReturnType<typeof taskDropZone> },
  ) {
    withDragRows(sourceId, id, ({ task: source }, { task: target }) => {
      if (zone === "inside" || zone === "topLevel") {
        void save({
          type: "update",
          id: source.id,
          revision: source.revision,
          patch: { parent_task_id: zone === "inside" ? target.id : null },
        });
      } else if (zone === "move") {
        beginEdit({
          targets: [batchTarget(source)],
          action: {
            type: "move",
            project_id: target.project_id,
            direction_id: target.direction_id,
          },
          destination: target.direction_id
            ? directionName(target.direction_id)
            : projectName(target.project_id),
        });
      } else {
        void reposition(source, target, zone);
      }
    });
  }

  async function submitBatch(intent: TaskBatchIntent, action: TaskBatchAction) {
    if (!navigator.onLine) return;
    if (await batchFeedback.apply(intent.targets, action)) {
      setBatchIntent(undefined);
      selection.clear();
    }
  }

  function clearProject() {
    updateList({ projectFilter: "", directionFilter: "" });
  }

  function openCreate(initial: TaskCreateContext) {
    beforeLeavingInline(() => {
      mutation.reset();
      setCreate(initial);
    });
  }

  function createNear(task: TimeTask, parent?: TimeTask, placement?: TaskCreateContext) {
    openCreate({
      teamId: task.team_id,
      ...placement,
      parent,
    });
  }

  function parentChoices(task: TimeTask) {
    const subtree = taskDescendants(task.id, childrenById);
    const invalid = new Set([task.id, task.parent_task_id, ...subtree.map((item) => item.id)]);
    const height = Math.max(
      0,
      ...subtree.map((item) => taskDepth(item, taskById) - taskDepth(task, taskById)),
    );
    return linkChoices.filter(
      (choice) =>
        !invalid.has(choice.task.id) &&
        writablePlacement(choice.task) &&
        taskDepth(choice.task, taskById) + 1 + height <= maxDepth(choice.task),
    );
  }

  function eligiblePeople(teamId: string, kind: "human" | "agent") {
    const members = new Set(
      links.filter((link) => link.team_id === teamId).map((link) => link.member_id),
    );
    return data.members
      .filter(
        (person) => person.kind === kind && person.status === "active" && members.has(person.id),
      )
      .map((person) => ({ id: person.id, name: person.display_name }));
  }

  function completionUndo() {
    return completionId ? (
      <div
        role="status"
        className="flex items-center justify-between gap-2 rounded-lg bg-muted px-3 py-1 text-sm"
      >
        {t("completionSaved")}
        <Button
          size="sm"
          variant="ghost"
          disabled={busy || offline}
          onClick={() => void saveFeature({ type: "undoCompletion", completionId })}
        >
          {t("undoCompletion")}
        </Button>
      </div>
    ) : null;
  }

  function teamForCreate(initial: TaskCreateContext) {
    if (initial.teamId) return initial.teamId;
    const linked = new Set(
      projectTeamLinks
        .filter((team) => team.project_id === initial.projectId)
        .map((team) => team.team_id),
    );
    const linkedTeams = activeTeams.filter((team) => linked.has(team.id));
    const available = initial.projectId ? linkedTeams : activeTeams;
    return (
      available.find((team) => team.id === teamFilter) ??
      available.find((team) => team.id === lastTeam) ??
      available[0]
    )?.id;
  }

  function beforeLeavingInline(run: () => void) {
    if (inlineEdit && inlineEdit.title.trim() !== inlineEdit.original) {
      setInlineExit({ run });
      return;
    }
    if (inlineEdit) setInlineEdit(undefined);
    run();
  }

  function startInlineEdit(task: TimeTask) {
    beforeLeavingInline(() => {
      mutation.reset();
      setInlineEdit({
        taskId: task.id,
        kind: "rename",
        title: task.title,
        original: task.title,
        revision: task.revision,
        requestId: crypto.randomUUID(),
      });
    });
  }

  function rowTitleKeyDown(event: React.KeyboardEvent<HTMLButtonElement>, task: TimeTask) {
    if (event.key === "F2" && writableTask(task) && !writesPaused) {
      event.preventDefault();
      startInlineEdit(task);
      return;
    }
    if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
    const position = visibleIndex.get(task.id)! + (event.key === "ArrowDown" ? 1 : -1);
    const id = visible[position]?.id;
    const next = [
      ...(event.currentTarget
        .closest("[data-task-list]")
        ?.querySelectorAll<HTMLButtonElement>("[data-task-row-title]") ?? []),
    ].find((button) => button.dataset.taskRowTitle === id);
    if (next) {
      event.preventDefault();
      next.focus();
    }
  }

  async function saveInline(next?: "sibling" | "subtask") {
    if (!inlineEdit || writesPaused) return;
    const task = taskById.get(inlineEdit.taskId);
    const title = inlineEdit.title.trim();
    if (!task || !title || !writableTask(task)) return;
    try {
      if (inlineEdit.kind === "rename" && title !== inlineEdit.original) {
        await mutation.mutateAsync({
          type: "update",
          id: task.id,
          revision: inlineEdit.revision,
          patch: { title },
        });
      } else if (inlineEdit.kind !== "rename") {
        if (
          !writablePlacement(task) ||
          (task.project_id && !projectMatchesTeam(task.project_id, task.team_id))
        )
          return;
        const parentId = inlineEdit.kind === "subtask" ? task.id : task.parent_task_id;
        const id = await mutation.mutateAsync({
          type: "create",
          title,
          teamId: task.team_id,
          requestId: inlineEdit.requestId,
          fields: parentId
            ? { parent_task_id: parentId }
            : { project_id: task.project_id, direction_id: task.direction_id },
          ...(task.project_id ? { requireLinkedProjectTeam: true } : {}),
        });
        setNotice(id || undefined);
      }
      if (inlineExit) {
        setInlineExit(undefined);
        setInlineEdit(undefined);
        inlineExit.run();
      } else if (next && (next === "subtask" ? canAddSubtask(task) : writablePlacement(task))) {
        setInlineEdit({
          taskId: task.id,
          kind: next,
          title: "",
          original: "",
          revision: task.revision,
          requestId: crypto.randomUUID(),
        });
      } else {
        setInlineEdit(undefined);
      }
    } catch {
      // The mutation error is shown beside the preserved draft.
    }
  }

  function renderInlineEdit() {
    if (!inlineEdit) return null;
    return (
      <TaskInlineEditor
        key={inlineEdit.requestId}
        kind={inlineEdit.kind}
        value={inlineEdit.title}
        busy={writesPaused}
        error={inlineExit ? null : error}
        onChange={(title) => setInlineEdit({ ...inlineEdit, title })}
        onSave={(next) => void saveInline(next)}
        onCancel={() => {
          if (!busy) {
            mutation.reset();
            setInlineEdit(undefined);
          }
        }}
      />
    );
  }

  function renderTask(task: TimeTask) {
    const state = stateById.get(task.state_id);
    const closed = isClosedTask(state);
    const next = teamStates(task.team_id).find(
      (candidate) =>
        candidate.is_type_default && candidate.type === (closed ? "unstarted" : "completed"),
    );
    const memberAllowed = writableTask(task);
    const label = state ? stateName(state) : t("unknownStatus");
    const canceled = state?.type === "canceled";
    const StatusIcon = canceled ? CircleX : closed ? CheckCircle2 : Circle;
    const focusState = taskFocus(task.id);
    const path = [projectName(task.project_id), directionPath(task.direction_id)]
      .filter(Boolean)
      .join(" / ");
    const estimateUnit = settingsById.get(task.team_id)?.estimate_unit;
    const timeEstimate =
      estimateUnit === "minutes" && task.estimate !== null
        ? t("minutes", { value: task.estimate })
        : task.estimate;
    const family = features ? familyStatus(task.id) : undefined;
    const depth = features ? Math.min(taskDepth(task, taskById), 3) : 0;
    const assigned = taskLabels(task.id);
    const selectedForBatch = selection.picked.has(task.id);
    const lane = laneById.get(task.id)?.lane;
    let previous: TimeTask | undefined;
    let nextSibling: TimeTask | undefined;
    if (lane) {
      // The lane contains the same row objects passed to renderTask.
      const index = lane.indexOf(task);
      previous = lane[index - 1];
      nextSibling = lane[index + 1];
    }
    const drop = drag.preview?.drop?.markerId === task.id ? drag.preview.drop.zone : undefined;
    return (
      <li
        key={task.id}
        data-task-sort-row={task.id}
        className={cn(
          "flex min-h-12 min-w-0 items-center gap-0.5 border-b py-0.5 last:border-b-0 sm:gap-1.5 sm:px-1",
          focusState && "bg-primary/5",
          selectedForBatch && "bg-muted/50",
          (drop === "inside" || drop === "move" || drop === "topLevel") &&
            "bg-primary/10 ring-2 ring-inset ring-primary",
        )}
        style={{
          marginInlineStart: depth > 0 ? depth * 8 : undefined,
          boxShadow:
            drop === "before"
              ? "inset 0 2px hsl(var(--primary))"
              : drop === "after"
                ? "inset 0 -2px hsl(var(--primary))"
                : undefined,
        }}
      >
        {batch && writableTeam(task) && (
          <TaskSelectionBox
            title={task.title}
            checked={selectedForBatch}
            phoneMode={selection.phoneMode && !phoneSorting}
            disabled={busy || offline}
            toggle={(shift) =>
              batchFeedback.setError(
                selection.toggle(task.id, shift, selectable) ? undefined : "limit",
              )
            }
          />
        )}
        {sortable && lane && (
          <TaskSortHandle
            title={task.title}
            phoneMode={phoneSorting}
            handleProps={drag.handle(task.id, task.title)}
          />
        )}
        <Button
          type="button"
          size="icon"
          variant="ghost"
          className="size-9 shrink-0"
          title={label}
          disabled={
            !next || !memberAllowed || busy || offline || !featureReady || state?.is_duplicate_state
          }
          aria-label={t(closed ? "reopenTask" : "completeTask", { title: task.title })}
          onClick={next ? () => requestTransition(task, next.id) : undefined}
        >
          <StatusIcon
            aria-hidden
            className={cn(
              "size-5",
              canceled ? "text-destructive" : closed && "text-teal-700 dark:text-teal-400",
            )}
          />
        </Button>
        <TaskRowTimer task={task} writable={memberAllowed} busy={busy || offline} closed={closed} />
        <div className="grid min-w-0 flex-1 items-center gap-x-2 gap-y-0.5 py-1 md:grid-cols-[6rem_minmax(0,1fr)]">
          <TaskRowSchedule task={task} className="col-start-1 row-start-2 md:row-start-1" />
          <div className="col-start-1 row-start-1 min-w-0 space-y-0.5 md:col-start-2">
            {inlineEdit?.taskId === task.id && inlineEdit.kind === "rename" ? (
              renderInlineEdit()
            ) : (
              <button
                type="button"
                data-task-row-title={task.id}
                aria-label={`${shownId(task)} ${task.title}`}
                className="flex min-w-0 flex-wrap items-baseline gap-x-2 rounded text-left hover:bg-muted/70 focus-visible:outline-2 focus-visible:outline-ring"
                onClick={() => selectTask(task.id)}
                onKeyDown={(event) => rowTitleKeyDown(event, task)}
              >
                <span className="break-all font-mono text-xs text-muted-foreground">
                  {shownId(task)}
                </span>
                <span
                  className={cn(
                    "min-w-0 break-words text-sm font-medium",
                    closed && "line-through",
                  )}
                >
                  {task.title}
                </span>
              </button>
            )}
            <div className="flex flex-wrap items-baseline gap-x-2 text-xs text-muted-foreground">
              {focusState && (
                <span className="font-medium text-primary">
                  {focusState === "paused" ? trackingText("paused") : t("inFocus")}
                </span>
              )}
              {task.project_id && onOpenProjectPath && projectById.has(task.project_id) ? (
                <button
                  type="button"
                  className="min-w-0 break-words text-left underline-offset-2 hover:underline"
                  onClick={() =>
                    beforeLeavingInline(() =>
                      onOpenProjectPath(task.project_id!, task.direction_id ?? undefined),
                    )
                  }
                >
                  {path}
                </button>
              ) : (
                <span className="min-w-0 break-words">{path}</span>
              )}
              {(closed || group !== "state" || depth > 0) && <span>{label}</span>}
              {task.parent_task_id && <span>{t("subtask")}</span>}
              {family && family.family.length > 0 && (
                <span>
                  {t("familyCount", { closed: family.closed, total: family.family.length })}
                </span>
              )}
              {!closed && blockersByTask.has(task.id) && (
                <span className="text-destructive">{t("taskBlocked")}</span>
              )}
              {task.due_date && (
                <span>
                  {t("dueDate")}{" "}
                  <TaskDate
                    date={task.due_date}
                    className={cn(
                      !closed && task.due_date < today && "font-medium text-destructive",
                    )}
                  />
                </span>
              )}
              {!!task.priority && <span>{t(`priorities.p${task.priority}`)}</span>}
              {task.assignee_member_id && (
                <span className="break-words">{assigneeName(task.assignee_member_id)}</span>
              )}
              {task.delegate_member_id && (
                <span className="break-words">{assigneeName(task.delegate_member_id)}</span>
              )}
              {timeEstimate !== null && <span title={t("estimate")}>{timeEstimate}</span>}
              {assigned.map((label) => (
                <TaskLabelChip key={label.id} label={label} scope={labelScope(label)} />
              ))}
            </div>
            {inlineEdit?.taskId === task.id && inlineEdit.kind !== "rename" && renderInlineEdit()}
          </div>
        </div>
        <TaskRowActual
          task={task}
          className="max-w-14 shrink-0 break-words text-right md:w-20 md:max-w-none"
        />
        <TaskRowMenu
          task={task}
          busy={busy || offline}
          actions={[
            { label: t("openTask"), run: () => selectTask(task.id) },
            memberAllowed && { label: t("edit"), run: () => startInlineEdit(task) },
            planning &&
              canSchedule(task) && {
                label: weekText("schedule"),
                run: () => setPlanTarget({ date: today, taskId: task.id }),
              },
            planning &&
              canSchedule(task) && {
                label: repeatText("repeat"),
                run: () => setRepeatTarget({ date: today, task }),
              },
            planning &&
              canSchedule(task) &&
              taskCanJoinGoal(task) && {
                label: weekText("attachGoal"),
                run: () => setGoalTasks([task]),
              },
            sortable &&
              previous && { label: bt("up"), run: () => void reposition(task, previous, "before") },
            sortable &&
              nextSibling && {
                label: bt("down"),
                run: () => void reposition(task, nextSibling, "after"),
              },
            Boolean(batch) &&
              writablePlacement(task) &&
              !task.parent_task_id && {
                label: bt("move"),
                run: () => beginEdit({ targets: [batchTarget(task)], initial: "project" }),
              },
            Boolean(features) &&
              canAddSubtask(task) && { label: t("newSubtask"), run: () => createNear(task, task) },
            Boolean(features) &&
              writablePlacement(task) && {
                label: t("makeSubtask"),
                run: () => {
                  mutation.reset();
                  setMovingTask(task);
                },
              },
            Boolean(features) &&
              Boolean(task.parent_task_id) &&
              writablePlacement(task) && {
                label: t("makeTopLevel"),
                run: () =>
                  void save({
                    type: "update",
                    id: task.id,
                    revision: task.revision,
                    patch: { parent_task_id: null },
                  }),
              },
            Boolean(batch) &&
              writableTeam(task) &&
              (Boolean(task.archived_at) || closed) && {
                label: bt(task.archived_at ? "actions.unarchive" : "actions.archive"),
                run: () =>
                  beginEdit({
                    targets: [batchTarget(task)],
                    initial: task.archived_at ? "unarchive" : "archive",
                  }),
              },
            Boolean(batch) &&
              writableTeam(task) && {
                label: bt("actions.trash"),
                destructive: true,
                run: () => beginEdit({ targets: [batchTarget(task)], initial: "trash" }),
              },
          ]}
        />
      </li>
    );
  }

  const writesPaused = busy || offline;
  const listFeedback = !selected && !create;
  const relatedError = transition ? undefined : featureError;
  const listBatchError = batchIntent ? undefined : batchFeedback.error;
  const labelManager = canWrite && scopes.length > 0 ? readyFeatures : undefined;
  const detailWritable = selected && writableTask(selected) && !detail.isError;
  const detailEstimateUnit = selected && settingsById.get(selected.team_id)?.estimate_unit;
  const canPlanSelected = selected && canSchedule(selected) && !detail.isError && !writesPaused;
  const activeFilters = [
    sort !== "order",
    teamFilter,
    !scoped && projectFilter,
    directionFilter,
    stateFilter,
    assigneeFilter,
    priorityFilter,
    activeLabelFilter,
    due,
  ].filter(Boolean).length;
  const GroupIcon =
    group === "project"
      ? Folder
      : group === "direction"
        ? GitBranch
        : group === "assignee"
          ? User
          : List;
  function groupMark(id: string) {
    const project = group === "project" ? projectById.get(id) : undefined;
    return project ? (
      <ProjectMark compact project={{ icon: project.icon, color: project.color_index }} />
    ) : (
      <GroupIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
    );
  }

  function resetFilters() {
    updateList({
      sort: "order",
      teamFilter: "",
      projectFilter: "",
      directionFilter: "",
      stateFilter: "",
      assigneeFilter: "",
      priorityFilter: "",
      labelFilter: "",
      due: undefined,
    });
  }

  function projectMatchesTeam(projectId: string, teamId: string) {
    return (
      !teamId ||
      projectTeamLinks.some((link) => link.project_id === projectId && link.team_id === teamId)
    );
  }

  function changeTeamFilter(teamId: string) {
    const labelTeamId = labelsById.get(labelFilter)?.team_id;
    const keepProject = scoped || !projectFilter || projectMatchesTeam(projectFilter, teamId);
    const keepAssignee =
      !teamId ||
      assigneeFilter === "none" ||
      eligiblePeople(teamId, "human").some(({ id }) => id === assigneeFilter);
    updateList({
      teamFilter: teamId,
      projectFilter: keepProject ? projectFilter : "",
      directionFilter: keepProject ? directionFilter : "",
      stateFilter: "",
      assigneeFilter: keepAssignee ? assigneeFilter : "",
      labelFilter: teamId && labelTeamId && labelTeamId !== teamId ? "" : labelFilter,
    });
  }

  const listHeading = () => (
    <div className="col-span-2 min-w-0">
      <div className="flex items-baseline gap-2">
        <h2 className="text-xl font-semibold tracking-tight">{t("heading")}</h2>
        <span
          className="text-sm tabular-nums text-muted-foreground"
          aria-label={t("resultCount", { count: visible.length })}
        >
          {visible.length}
        </span>
      </div>
      {scoped ? (
        <p className="mt-1 break-words text-sm text-muted-foreground">
          {noProject ? t("noProject") : projectName(scopeProjectId)}
        </p>
      ) : (
        projectScope && (
          <Button
            variant="ghost"
            size="sm"
            className="mt-1 h-auto max-w-full whitespace-normal px-0 text-left"
            onClick={clearProject}
          >
            {projectScope.name}
            <X aria-label={t("clearProject")} />
          </Button>
        )
      )}
      {noProject && <p className="mt-1 text-sm text-muted-foreground">{t("assignProjectHint")}</p>}
    </div>
  );

  const listActions = () => (
    <>
      {labelManager && (
        <Button
          className="col-start-1 row-start-2 max-sm:size-9"
          title={t("manageLabels")}
          variant="outline"
          disabled={writesPaused}
          onClick={() => {
            labelManager.mutation.reset();
            setManagingLabels(true);
          }}
        >
          <Tags className="sm:hidden" aria-hidden />
          <span className="max-sm:sr-only">{t("manageLabels")}</span>
        </Button>
      )}
      {tracking?.show && (
        <>
          <TaskListToday />
          <div className="col-start-2 row-start-2">
            <TrackingAddTimeButton data={data} date={today} label={t("timeAction")} />
          </div>
        </>
      )}
    </>
  );

  const listCreateAction = () =>
    canWrite &&
    activeTeams.length > 0 &&
    (!projectFilter || openProjectIds.has(projectFilter)) &&
    (!directionFilter || openDirectionIds.has(directionFilter)) && (
      <Button
        size="icon"
        className="col-start-4 row-start-1 size-9"
        title={t("newTask")}
        aria-label={t("newTask")}
        disabled={writesPaused}
        onClick={() =>
          openCreate({
            projectId: projectFilter || undefined,
            directionId: directionFilter || undefined,
          })
        }
      >
        <Plus aria-hidden />
      </Button>
    );

  const renderFilters = () => (
    <TaskFilters
      search={search}
      setSearch={(search) => updateList({ search })}
      count={activeFilters}
      heading={listHeading()}
      actions={listActions()}
      createAction={listCreateAction()}
      onReset={resetFilters}
      primary={
        <>
          <TaskQuickViews
            view={view}
            setView={(view) => updateList({ view })}
            disabled={noProject}
            showBlocked={Boolean(features)}
            onOpenTrash={onOpenTrash ? () => beforeLeavingInline(onOpenTrash) : undefined}
          />
          <TaskFilterSelect
            compact
            label={t("groupBy")}
            value={group}
            onValueChange={(value) => changeGrouping(value as TaskGroup)}
          >
            {taskGroups.map((item) => (
              <SelectItem value={item} key={item}>
                {t(`groups.${item}`)}
              </SelectItem>
            ))}
          </TaskFilterSelect>
        </>
      }
      advanced={
        <>
          {teams.length > 1 && (
            <TaskFilterSelect
              label={t("teamFilter")}
              value={teamFilter}
              emptyLabel={t("allTeams")}
              onValueChange={changeTeamFilter}
            >
              {teams.map((team) => (
                <SelectItem value={team.id} key={team.id}>
                  {team.name}
                </SelectItem>
              ))}
            </TaskFilterSelect>
          )}
          <TaskFilterSelect
            label={t("sort")}
            value={sort}
            onValueChange={(value) => updateList({ sort: value as TaskSort })}
          >
            {taskSorts.map((item) => (
              <SelectItem value={item} key={item}>
                {t(`sorts.${item}`)}
              </SelectItem>
            ))}
          </TaskFilterSelect>
          <TaskFilterSelect
            label={t("projectFilter")}
            value={projectFilter}
            disabled={scoped}
            emptyLabel={t("any")}
            onValueChange={(projectFilter) => updateList({ projectFilter, directionFilter: "" })}
          >
            {projects
              .filter((project) => scoped || projectMatchesTeam(project.id, teamFilter))
              .map((project) => (
                <SelectItem value={project.id} key={project.id}>
                  {project.name}
                </SelectItem>
              ))}
          </TaskFilterSelect>
          <TaskFilterSelect
            label={t("directionFilter")}
            value={directionFilter}
            emptyLabel={t("any")}
            disabled={!projectFilter}
            onValueChange={(directionFilter) => updateList({ directionFilter })}
          >
            {directions
              .filter((direction) => direction.project_id === projectFilter)
              .map((direction) => (
                <SelectItem value={direction.id} key={direction.id}>
                  {direction.name}
                </SelectItem>
              ))}
          </TaskFilterSelect>
          <TaskFilterSelect
            label={t("stateFilter")}
            value={stateFilter}
            emptyLabel={t("any")}
            onValueChange={(stateFilter) => updateList({ stateFilter })}
          >
            {states
              .filter((state) => !teamFilter || state.team_id === teamFilter)
              .map((state) => {
                const key =
                  !teamFilter && teams.length > 1 ? teamById.get(state.team_id)?.key : undefined;
                return (
                  <SelectItem value={state.id} key={state.id}>
                    {key ? `${stateName(state)} · ${key}` : stateName(state)}
                  </SelectItem>
                );
              })}
          </TaskFilterSelect>
          <TaskFilterSelect
            label={t("assigneeFilter")}
            value={assigneeFilter}
            emptyLabel={t("any")}
            onValueChange={(assigneeFilter) => updateList({ assigneeFilter })}
          >
            <SelectItem value="none">{t("unassigned")}</SelectItem>
            {data.members
              .filter(
                (person) =>
                  person.kind === "human" &&
                  (!teamFilter ||
                    links.some(
                      (link) => link.team_id === teamFilter && link.member_id === person.id,
                    )),
              )
              .map((person) => (
                <SelectItem key={person.id} value={person.id}>
                  {person.display_name}
                </SelectItem>
              ))}
          </TaskFilterSelect>
          <TaskFilterSelect
            label={t("priorityFilter")}
            value={priorityFilter}
            emptyLabel={t("any")}
            onValueChange={(priorityFilter) => updateList({ priorityFilter })}
          >
            {[0, 1, 2, 3, 4].map((priority) => (
              <SelectItem value={String(priority)} key={priority}>
                {t(`priorities.p${priority}`)}
              </SelectItem>
            ))}
          </TaskFilterSelect>
          <TaskDueDateFilter value={due} onChange={(due) => updateList({ due })} />
          {featureData && (
            <TaskFilterSelect
              label={t("labelFilter")}
              value={activeLabelFilter}
              emptyLabel={t("any")}
              onValueChange={(labelFilter) => updateList({ labelFilter })}
            >
              {[...labelsById.values()]
                .filter((label) => !teamFilter || !label.team_id || label.team_id === teamFilter)
                .map((label) => (
                  <SelectItem key={label.id} value={label.id}>
                    {`${label.name} · ${labelScope(label)}`}
                  </SelectItem>
                ))}
            </TaskFilterSelect>
          )}
        </>
      }
    />
  );

  const featureLoadFeedback = features?.query.isError && !offline && (
    <div
      role="alert"
      className="flex items-center justify-between gap-2 rounded-lg border p-3 text-sm"
    >
      {t("featureLoadError")}
      <Button size="sm" variant="outline" onClick={() => void features.query.refetch()}>
        {common("retry")}
      </Button>
    </div>
  );

  const renderList = () => (
    <>
      {renderFilters()}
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
      {error && listFeedback && !inlineEdit && (
        <p
          role="alert"
          className="rounded-lg border border-destructive/30 p-3 text-sm text-destructive"
        >
          {error}
        </p>
      )}
      {featureLoadFeedback}
      {relatedError && !selected && !managingLabels && (
        <p role="alert" className="text-sm text-destructive">
          {relatedError}
        </p>
      )}
      {notice && listFeedback && (
        <div
          role="status"
          className="flex items-center justify-between gap-2 rounded-lg bg-muted px-3 py-1 text-sm"
        >
          {t(taskById.has(notice) && !visibleIndex.has(notice) ? "createdHidden" : "createdNotice")}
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
      {listFeedback && completionUndo()}
      {closedNotice && listFeedback && view === "active" && (
        <div
          role="status"
          className="flex items-center justify-between gap-2 rounded-lg bg-muted px-3 py-1 text-sm"
        >
          {t("closedNotice")}
          <Button
            size="sm"
            variant="ghost"
            onClick={() => {
              updateList({ view: "all", stateFilter: "" });
              setClosedNotice(false);
            }}
          >
            {t("views.all")}
          </Button>
        </div>
      )}
      {batch && (
        <>
          <TaskBatchFeedback feedback={batchFeedback} busy={writesPaused} />
          <TaskBatchFailure error={listBatchError} />
          {selectable.length > 0 && (
            <TaskBatchBar
              count={targets.length}
              busy={writesPaused || !featureReady}
              selection={selection}
              sorting={phoneSorting}
              canSort={laneById.size > 0}
              toggleSelecting={() => {
                setPhoneSorting(false);
                selection.togglePhone();
              }}
              toggleSorting={() => {
                if (!phoneSorting) {
                  if (selection.phoneMode) selection.togglePhone();
                  updateList({ sort: "order" });
                }
                setPhoneSorting(!phoneSorting);
              }}
              edit={() => beginEdit({ targets })}
              attachGoal={
                planning
                  ? () => setGoalTasks(targets.map(({ task_id }) => taskById.get(task_id)!))
                  : undefined
              }
            />
          )}
          <TaskSortPreview preview={drag.preview} />
        </>
      )}

      {!sections.length && (
        <p className="rounded-xl border p-5 text-sm text-muted-foreground" role="status">
          {reference.isFetching ? common("loading") : t("empty")}
        </p>
      )}
      {outsideResults && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-1 text-sm">
          <span>
            {shownId(outsideResults)} · {outsideResults.title}
          </span>
          <Button size="sm" variant="ghost" onClick={() => selectTask(outsideResults.id)}>
            {t("openById")}
          </Button>
        </div>
      )}
      {inlineEdit && !visibleIndex.has(inlineEdit.taskId) && renderInlineEdit()}
      {sections.map((section) => (
        <section key={section.id} className="space-y-1">
          {section.heading && (
            <h3 className="flex min-h-8 flex-wrap items-center gap-2 break-words px-1 text-sm font-semibold">
              {groupMark(section.id)}
              {section.heading}
              <span className="font-normal tabular-nums text-muted-foreground">
                {section.tasks.length}
              </span>
            </h3>
          )}
          <ul>{section.tasks.map(renderTask)}</ul>
        </section>
      ))}
      {batchIntent && (
        <TaskBatchDialog
          intent={batchIntent}
          options={{
            states: states
              .filter(
                (state) =>
                  !state.is_duplicate_state &&
                  batchIntent.targets.some(
                    (item) => taskById.get(item.task_id)?.team_id === state.team_id,
                  ),
              )
              .filter(
                (state) =>
                  state.type !== "triage" || settingsById.get(state.team_id)?.triage_enabled,
              )
              .map((state) => {
                const key = teamById.get(state.team_id)?.key;
                const name = stateName(state);
                return { ...state, name: key ? `${key} · ${name}` : name };
              }),
            teams: activeTeams,
            people: data.members
              .filter((person) => person.kind === "human" && person.status === "active")
              .map((person) => ({ id: person.id, name: person.display_name })),
            projects: createProjects,
            directions: openDirections.map((direction) => ({
              ...direction,
              name: `${projectName(direction.projectId)} · ${direction.name}`,
            })),
            labels: [...labelsById.values()].map((label) => ({
              ...label,
              name: `${label.name} · ${labelScope(label)}`,
            })),
            allArchived: batchIntent.targets.every(
              (item) => taskById.get(item.task_id)?.archived_at,
            ),
            canArchive: batchIntent.targets.some((item) => {
              const task = taskById.get(item.task_id);
              return task && isClosedTask(stateById.get(task.state_id));
            }),
            hasSubtasks: batchIntent.targets.some(
              (item) => familyStatus(item.task_id).family.length > 0,
            ),
            needsCloseMode: batchIntent.targets.some((item) => {
              const task = taskById.get(item.task_id);
              return (
                task &&
                (settingsById.get(task.team_id)?.subtask_close_policy ?? "ask") === "ask" &&
                familyStatus(task.id).open.length > 0
              );
            }),
            blockers: [
              ...new Set(
                batchIntent.targets.flatMap((item) =>
                  [
                    item.task_id,
                    ...familyStatus(item.task_id).open.map((child) => child.id),
                  ].flatMap((id) =>
                    (blockersByTask.get(id) ?? []).map(
                      (blocker) => `${shownId(blocker)} · ${blocker.title}`,
                    ),
                  ),
                ),
              ),
            ],
          }}
          busy={busy}
          offline={offline}
          error={batchFeedback.error}
          close={() => {
            batchFeedback.setError(undefined);
            setBatchIntent(undefined);
          }}
          apply={(action) => void submitBatch(batchIntent, action)}
        />
      )}
    </>
  );

  const scopedCreateTeams = overlayCreationProjectId
    ? new Set(
        projectTeamLinks
          .filter((link) => link.project_id === overlayCreationProjectId)
          .map((link) => link.team_id),
      )
    : undefined;
  const chooseTeamAgain = Boolean(
    !create?.parent &&
    action?.type === "create" &&
    action.requireLinkedProjectTeam &&
    mutation.error instanceof TimeTaskError &&
    mutation.error.code === "PT409",
  );
  const overlays = (
    <>
      {inlineExit && inlineEdit && (
        <TaskInlinePrompt
          busy={busy}
          canSave={!offline && Boolean(inlineEdit.title.trim())}
          error={error}
          onSave={() => void saveInline()}
          onCancel={() => setInlineExit(undefined)}
          onDiscard={() => {
            setInlineExit(undefined);
            setInlineEdit(undefined);
            mutation.reset();
            inlineExit.run();
          }}
        />
      )}
      {create && canWrite && (
        <TaskCreateDialog
          initial={{ ...create, teamId: scopedCreateTeams ? create.teamId : teamForCreate(create) }}
          teams={
            scopedCreateTeams
              ? activeTeams.filter((team) => scopedCreateTeams.has(team.id))
              : activeTeams
          }
          projects={
            overlayCreationProjectId
              ? createProjects.filter((project) => project.id === overlayCreationProjectId)
              : createProjects
          }
          directions={openDirections}
          projectScope={
            scopedCreateTeams ? { chooseTeamAgain, onTeamChange: mutation.reset } : undefined
          }
          projectTeams={{ links: projectTeamLinks, chooseTeamAgain, onTeamChange: mutation.reset }}
          busy={busy}
          offline={offline}
          error={
            chooseTeamAgain ? t("projectTeamUnavailable") : action?.type === "update" ? null : error
          }
          close={() => setCreate(undefined)}
          save={save}
        />
      )}
      {managingLabels && labelManager && (
        <TaskLabelManager
          labels={labelManager.data.labels}
          scopes={scopes}
          busy={busy}
          offline={offline}
          error={featureError}
          close={() => setManagingLabels(false)}
          save={saveFeature}
        />
      )}
      {movingTask && (
        <TaskParentPicker
          workspaceId={workspaceId}
          choices={parentChoices(movingTask)}
          busy={writesPaused}
          error={taskError(movingTask.id)}
          close={() => setMovingTask(undefined)}
          save={(parentId) =>
            save({
              type: "update",
              id: movingTask.id,
              revision: movingTask.revision,
              patch: { parent_task_id: parentId },
            })
          }
        />
      )}
      {!create &&
        selectedId &&
        (selected && detail.data && !accessDenied(detail.error) ? (
          <TaskCard
            key={selectedId}
            initialEdit={taskOverlay?.edit && selectedId === taskOverlay.taskId}
            task={selected}
            detail={detail.data}
            identifier={shownId(selected)}
            team={teamById.get(selected.team_id)?.name ?? ""}
            project={projectName(selected.project_id)}
            direction={selected.direction_id ? directionName(selected.direction_id) : undefined}
            unit={detailEstimateUnit ?? "minutes"}
            states={teamStates(selected.team_id, detail.data.state_id)}
            people={eligiblePeople(selected.team_id, "human")}
            subtasks={tasks
              .filter((task) => task.parent_task_id === selected.id && !task.archived_at)
              .map((task) => ({ task, identifier: shownId(task) }))}
            parent={parent ? { task: parent, identifier: shownId(parent) } : undefined}
            placement={{
              teams: activeTeams,
              projects: createProjects,
              directions: openDirections,
              delegates: eligiblePeople(selected.team_id, "agent"),
              teamMembers: activeTeams.map((team) => ({
                teamId: team.id,
                people: eligiblePeople(team.id, "human"),
                delegates: eligiblePeople(team.id, "agent"),
                estimateUnit: settingsById.get(team.id)?.estimate_unit,
              })),
            }}
            descriptionDrafts={descriptionDrafts.current}
            statusDisabled={!featureReady}
            statusFeedback={taskOverlay && featureLoadFeedback}
            blockers={
              isClosedTask(stateById.get(selected.state_id))
                ? undefined
                : blockersByTask.get(selected.id)?.map((blocker) => ({
                    id: blocker.id,
                    label: `${shownId(blocker)} · ${blocker.title}`,
                  }))
            }
            canWrite={Boolean(detailWritable)}
            busy={busy}
            offline={offline}
            error={detail.isError ? t("loadError") : taskError(selected.id)}
            close={() => selectTask()}
            selectTask={selectTask}
            save={save}
            resetError={mutation.reset}
            createSubtask={
              canAddSubtask(selected)
                ? (placement) => createNear(selected, selected, placement)
                : undefined
            }
            newSibling={
              writablePlacement(selected) && (!selected.parent_task_id || parent)
                ? (placement) => createNear(selected, parent, placement)
                : undefined
            }
            onStatusChange={
              features
                ? (stateId) =>
                    requestTransition(
                      {
                        ...selected,
                        revision: detail.data!.revision,
                        state_id: detail.data!.state_id,
                      },
                      stateId,
                    )
                : undefined
            }
            planningPanel={
              planning && (
                <TaskWeekPanel
                  data={data}
                  task={selected}
                  today={today}
                  monday={monday}
                  canEdit={Boolean(detailWritable && !writesPaused)}
                  onSchedule={canPlanSelected ? setPlanTarget : undefined}
                  onRepeat={
                    canPlanSelected
                      ? () => setRepeatTarget({ date: today, task: selected })
                      : undefined
                  }
                  onAttach={
                    canPlanSelected && taskCanJoinGoal(selected)
                      ? () => setGoalTasks([selected])
                      : undefined
                  }
                  onOpenGoal={onOpenGoal}
                />
              )
            }
            trackingPanel={
              tracking?.show && (
                <TrackingTaskPanel data={data} task={selected} estimateUnit={detailEstimateUnit} />
              )
            }
            taskFeatures={
              featureData && (
                <>
                  {completionUndo()}
                  {relatedError && (
                    <p role="alert" className="text-sm text-destructive">
                      {relatedError}
                    </p>
                  )}
                  <TaskLabels
                    labels={featureData.labels.filter(
                      (label) => !inactiveGroups.has(label.parent_label_id ?? ""),
                    )}
                    assigned={taskLabels(selected.id)}
                    teamId={selected.team_id}
                    scope={labelScope}
                    editable={Boolean(detailWritable && !writesPaused)}
                    onChange={(labelId, assigned) =>
                      void saveFeature({
                        type: "setLabel",
                        taskId: selected.id,
                        revision: detail.data!.revision,
                        labelId,
                        assigned,
                      })
                    }
                  />
                  <TaskRelations
                    workspaceId={workspaceId}
                    task={{ ...selected, revision: detail.data.revision }}
                    choices={linkChoices}
                    relations={featureData.relations}
                    editable={Boolean(detailWritable)}
                    busy={busy}
                    offline={offline}
                    error={featureError}
                    save={saveFeature}
                    openTask={selectTask}
                  />
                </>
              )
            }
          />
        ) : (
          <TaskUnavailableSheet
            title={detail.isPending ? common("loading") : t("unavailableTask")}
            onClose={() => selectTask()}
            onRetry={detail.isError ? () => void detail.refetch() : undefined}
          />
        ))}
      {planTarget && (
        <WeekPlanEditor data={data} target={planTarget} onClose={() => setPlanTarget(undefined)} />
      )}
      {repeatTarget && (
        <WeekRepeatEditor
          data={data}
          target={repeatTarget}
          onClose={() => setRepeatTarget(undefined)}
        />
      )}
      {goalTasks && (
        <TaskGoalDialog
          data={data}
          tasks={goalTasks}
          monday={monday}
          onClose={() => setGoalTasks(undefined)}
        />
      )}
      {transition && (
        <TaskTransitionDialog
          transition={{ ...transition, openCount: familyStatus(transition.task.id).open.length }}
          busy={busy}
          offline={offline}
          error={featureError ?? taskError(transition.task.id)}
          close={() => setTransition(undefined)}
          proceed={(mode) => {
            void applyTransition(transition, mode).then((success) => {
              if (success) setTransition(undefined);
            });
          }}
        />
      )}
    </>
  );
  return taskOverlay ? (
    overlays
  ) : (
    <section className="space-y-4" data-task-list>
      {renderList()}
      {overlays}
    </section>
  );
}

function TaskUnavailableSheet({
  title,
  onClose,
  onRetry,
}: {
  title: string;
  onClose: () => void;
  onRetry?: () => void;
}) {
  const common = useTranslations("common");
  return (
    <Sheet open onOpenChange={(open) => !open && onClose()}>
      <SheetContent aria-describedby={undefined} side="right" className="h-dvh w-full sm:max-w-xl">
        <SheetHeader>
          <SheetTitle>{title}</SheetTitle>
        </SheetHeader>
        {onRetry && (
          <Button variant="outline" onClick={onRetry}>
            {common("retry")}
          </Button>
        )}
      </SheetContent>
    </Sheet>
  );
}

export function TimeTaskOverlay({ data, ...taskOverlay }: TaskOverlay & { data: TimeWorkspace }) {
  const query = useTimeTaskFeatures(data.workspace.id);
  const mutation = useTimeTaskFeatureMutation(data.workspace.id);
  return (
    <TimeTasks data={data} taskOverlay={taskOverlay} features={{ query, mutation }} planning />
  );
}

export function TimeTasksWithFeatures(
  props: Omit<React.ComponentProps<typeof TimeTasks>, "features" | "batch" | "planning">,
) {
  const query = useTimeTaskFeatures(props.data.workspace.id);
  const mutation = useTimeTaskFeatureMutation(props.data.workspace.id);
  const batch = useTimeTaskBatch(props.data.workspace.id);
  return (
    <TaskTimingProvider data={props.data}>
      <TimeTasks {...props} features={{ query, mutation }} batch={batch} planning />
    </TaskTimingProvider>
  );
}
