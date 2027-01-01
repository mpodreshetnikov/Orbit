"use client";

import React, { createContext, useContext, useState } from "react";
import { useTranslations } from "next-intl";
import { CheckCircle2, Circle, CircleX, Pencil } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useTimeTaskFeatureMutation, useTimeTaskFeatures } from "@/hooks/use-time-task-features";
import {
  TimeTaskError,
  useTimeTaskMutation,
  useTimeTasks,
  type TimeTask,
  type TimeTaskState,
} from "@/hooks/use-time-tasks";
import type { TimeWorkspace } from "@/hooks/use-time-workspace";
import { cn } from "@/lib/utils";
import { TaskDate } from "./task-date";
import { useTaskOffline } from "./task-dialog";
import { TaskRowMenu } from "./task-row-menu";
import {
  TaskRowActual,
  TaskRowSchedule,
  TaskRowTimer,
  TaskTimingProvider,
  useTaskFocus,
} from "./task-timing";
import { TaskTransitionDialog, taskTransitionIntent, type TaskTransition } from "./task-transition";
import {
  isClosedTask,
  localizedState,
  taskChildren,
  taskDescendants,
  taskIdentifier,
} from "./task-views";
import { useTrackingTimer } from "./tracking-timer";

type ProjectRow = {
  identifier: string;
  state?: TimeTaskState;
  toggleStatus?: () => void;
  writable: boolean;
  busy: boolean;
};
const ProjectRowContext = createContext<((task: TimeTask) => ProjectRow) | null>(null);

function groupByTask<T>(items: readonly T[], taskId: (item: T) => string | null) {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const id = taskId(item);
    if (!id) continue;
    const group = groups.get(id);
    if (group) group.push(item);
    else groups.set(id, [item]);
  }
  return groups;
}

export function ProjectTaskRowsProvider({
  data,
  active,
  children,
}: {
  data: TimeWorkspace;
  active?: boolean;
  children: React.ReactNode;
}) {
  const t = useTranslations("time.task");
  const offline = useTaskOffline();
  const workspaceId = data.workspace.id;
  const query = useTimeTasks(workspaceId);
  const features = useTimeTaskFeatures(workspaceId);
  const featureMutation = useTimeTaskFeatureMutation(workspaceId);
  const mutation = useTimeTaskMutation(workspaceId);
  const [transition, setTransition] = useState<TaskTransition>();
  const [completionId, setCompletionId] = useState<string>();
  const taskById = new Map(query.data?.tasks.map((task) => [task.id, task]));
  const childrenById = query.data ? taskChildren(query.data.tasks) : new Map<string, TimeTask[]>();
  const identifiers = new Map(
    query.data?.identifiers
      .filter((item) => item.is_current)
      .map((item) => [item.task_id, item.identifier]),
  );
  const teamKeys = new Map(data.teams.map((team) => [team.id, team.key]));
  const joined = new Set(
    data.links.filter((link) => link.member_id === data.me.id).map((link) => link.team_id),
  );
  const activeTeams = new Set(
    data.teams.filter((team) => !team.archived_at && joined.has(team.id)).map((team) => team.id),
  );
  const states = query.data?.states;
  const stateById = new Map(states?.map((state) => [state.id, state]));
  const policyByTeam = new Map(
    query.data?.teams.map((team) => [team.id, team.subtask_close_policy]),
  );
  const blockers = groupByTask(features.data?.relations ?? [], (relation) =>
    relation.type === "blocks" ? relation.related_task_id : null,
  );
  const canWrite =
    data.me.kind === "human" &&
    data.me.status === "active" &&
    ["member", "admin", "owner"].includes(data.me.role);
  const busy = mutation.isPending || featureMutation.isPending;
  const error = mutation.error ?? featureMutation.error;
  const errorText =
    error instanceof TimeTaskError && error.code === "PT409"
      ? t("stale")
      : error
        ? t("saveError")
        : null;

  function identifier(task: TimeTask) {
    return taskIdentifier(task, teamKeys.get(task.team_id), identifiers.get(task.id));
  }

  async function apply(intent: TaskTransition, mode?: "parent" | "all") {
    const { task, state } = intent;
    try {
      if (state.type === "completed") {
        const id = await featureMutation.mutateAsync({
          type: "complete",
          taskId: task.id,
          revision: task.revision,
          stateId: state.id,
          mode,
        });
        setCompletionId(id ?? undefined);
      } else {
        await mutation.mutateAsync({
          type: "update",
          id: task.id,
          revision: task.revision,
          patch: { state_id: state.id },
        });
      }
      setTransition(undefined);
    } catch (cause) {
      if (cause instanceof TimeTaskError && cause.code === "PT422")
        setTransition({ ...intent, family: true });
    }
  }

  function requestStatus(task: TimeTask, state: TimeTaskState) {
    mutation.reset();
    featureMutation.reset();
    const intent = taskTransitionIntent({
      task,
      state,
      current: stateById.get(task.state_id),
      policy: policyByTeam.get(task.team_id) ?? "ask",
      openSubtasks: taskDescendants(task.id, childrenById).filter(
        (child) => !child.archived_at && !isClosedTask(stateById.get(child.state_id)),
      ),
      blockersFor: (item) =>
        (blockers.get(item.id) ?? []).flatMap((relation) => {
          const blocker = taskById.get(relation.task_id);
          return blocker && !blocker.archived_at && !isClosedTask(stateById.get(blocker.state_id))
            ? [`${identifier(blocker)} · ${blocker.title}`]
            : [];
        }),
    });
    if (intent.family || intent.blockers.length) setTransition(intent);
    else void apply(intent);
  }

  function projectRow(task: TimeTask): ProjectRow {
    const state = stateById.get(task.state_id);
    const writable =
      canWrite && !query.isError && !task.archived_at && activeTeams.has(task.team_id);
    const closed = Boolean(task.completed_at || task.canceled_at || isClosedTask(state));
    const next =
      writable && !state?.is_duplicate_state && features.data && !features.isError
        ? states?.find(
            (candidate) =>
              candidate.team_id === task.team_id &&
              candidate.is_type_default &&
              candidate.type === (closed ? "unstarted" : "completed"),
          )
        : undefined;
    return {
      identifier: identifier(task),
      state,
      writable,
      busy: busy || offline,
      toggleStatus: next ? () => requestStatus(task, next) : undefined,
    };
  }

  return (
    <TaskTimingProvider data={data} active={active}>
      <ProjectRowContext.Provider value={projectRow}>
        {completionId && (
          <div
            role="status"
            className="flex items-center justify-between gap-2 rounded-lg bg-muted px-3 py-1 text-sm"
          >
            {t("completionSaved")}
            <Button
              size="sm"
              variant="ghost"
              disabled={busy || offline}
              onClick={() => {
                void featureMutation
                  .mutateAsync({ type: "undoCompletion", completionId })
                  .then(() => setCompletionId(undefined))
                  .catch(() => undefined);
              }}
            >
              {t("undoCompletion")}
            </Button>
          </div>
        )}
        {!transition && errorText && (
          <p role="alert" className="text-sm text-destructive">
            {errorText}
          </p>
        )}
        {children}
        {transition && (
          <TaskTransitionDialog
            transition={transition}
            busy={busy}
            offline={offline}
            error={errorText}
            close={() => setTransition(undefined)}
            proceed={(mode) => void apply(transition, mode)}
          />
        )}
      </ProjectRowContext.Provider>
    </TaskTimingProvider>
  );
}

export function ProjectTaskRow({
  data,
  task,
  onOpen,
  onEdit,
}: {
  data: TimeWorkspace;
  task: TimeTask;
  onOpen: () => void;
  onEdit?: () => void;
}) {
  const row = useContext(ProjectRowContext)?.(task);
  const t = useTranslations("time.task");
  const trackingText = useTranslations("time.tracking");
  const tracking = useTrackingTimer();
  const focusState = useTaskFocus()(task.id);
  const closed = Boolean(task.completed_at || task.canceled_at || isClosedTask(row?.state));
  const canceled = Boolean(task.canceled_at || row?.state?.type === "canceled");
  const StatusIcon = canceled ? CircleX : closed ? CheckCircle2 : Circle;
  const statusLabel = row?.state
    ? localizedState(row.state, (key) => t(`workflow.${key}`))
    : t("unknownStatus");
  const identifier =
    row?.identifier ??
    taskIdentifier(task, data.teams.find((team) => team.id === task.team_id)?.key);

  return (
    <div
      className={cn(
        "grid min-w-0 grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-1 border-b py-0.5 sm:gap-x-2",
        tracking?.show
          ? "sm:grid-cols-[auto_minmax(0,1fr)_minmax(8rem,10rem)_5rem_auto]"
          : "sm:grid-cols-[auto_minmax(0,1fr)_minmax(8rem,10rem)_auto]",
        focusState && "bg-primary/5",
      )}
    >
      <div className="flex items-center">
        <Button
          type="button"
          size="icon"
          variant="ghost"
          className="size-9"
          title={statusLabel}
          aria-label={t(closed ? "reopenTask" : "completeTask", { title: task.title })}
          disabled={!row?.toggleStatus || row.busy}
          onClick={row?.toggleStatus}
        >
          <StatusIcon
            aria-hidden
            className={cn(
              canceled ? "text-destructive" : closed && "text-teal-700 dark:text-teal-400",
            )}
          />
        </Button>
        <TaskRowTimer
          task={task}
          writable={Boolean(row?.writable)}
          busy={row?.busy}
          closed={closed}
        />
      </div>
      <button
        type="button"
        data-project-task-title={task.id}
        aria-label={`${identifier} ${task.title}`}
        onClick={onOpen}
        onKeyDown={(event) => {
          if (event.key === "F2" && row?.writable && !row.busy && onEdit) {
            event.preventDefault();
            onEdit();
          }
        }}
        className="flex min-w-0 flex-wrap items-baseline gap-x-2 rounded px-1 py-1 sm:py-2 text-left hover:bg-muted/70 focus-visible:outline-2 focus-visible:outline-ring"
      >
        <span className="order-last break-all font-mono text-xs text-muted-foreground sm:order-none">
          {identifier}
        </span>
        <span className={cn("min-w-0 break-words text-sm font-medium", closed && "line-through")}>
          {task.title}
        </span>
        {closed && <span className="text-xs text-muted-foreground">{statusLabel}</span>}
        {focusState && (
          <span className="text-xs font-medium text-primary">
            {focusState === "paused" ? trackingText("paused") : t("inFocus")}
          </span>
        )}
      </button>
      <div className="col-span-full col-start-1 row-start-2 flex min-w-0 items-center gap-2 sm:contents">
        <div className="min-w-0 text-xs text-muted-foreground sm:col-start-3 sm:row-start-1 sm:text-right">
          <TaskRowSchedule task={task} compact />
          {task.due_date && (
            <span>
              {t("dueDate")} <TaskDate date={task.due_date} />
            </span>
          )}
        </div>
        <TaskRowActual
          task={task}
          className="ml-auto sm:col-start-4 sm:row-start-1 sm:ml-0 sm:text-right"
        />
      </div>
      <div
        className={cn(
          "col-start-3 row-start-1 flex items-center",
          tracking?.show ? "sm:col-start-5" : "sm:col-start-4",
        )}
      >
        {row?.writable && onEdit && (
          <Button
            type="button"
            size="icon"
            variant="ghost"
            className="hidden sm:inline-flex sm:size-9"
            disabled={row.busy}
            aria-label={`${t("edit")} ${task.title}`}
            title={t("edit")}
            onClick={onEdit}
          >
            <Pencil aria-hidden />
          </Button>
        )}
        <TaskRowMenu
          task={task}
          busy={row?.busy ?? false}
          actions={[
            { label: t("openTask"), run: onOpen },
            row?.writable && onEdit ? { label: t("edit"), run: onEdit } : undefined,
          ]}
        />
      </div>
    </div>
  );
}
