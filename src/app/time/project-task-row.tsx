"use client";

import React, { createContext, useContext, useEffect, useState } from "react";
import { useFormatter, useTranslations } from "next-intl";
import { CheckCircle2, Circle, CircleX, Pause, Pencil, Play } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useTimePlans, type TimePlan } from "@/hooks/use-time-plans";
import { useTimeTaskFeatureMutation, useTimeTaskFeatures } from "@/hooks/use-time-task-features";
import type { TrackingTimerAction } from "@/hooks/use-time-tracking";
import {
  TimeTaskError,
  useTimeTaskMutation,
  useTimeTasks,
  type TimeTask,
  type TimeTaskState,
} from "@/hooks/use-time-tasks";
import type { TimeWorkspace } from "@/hooks/use-time-workspace";
import { localDayStartUtc } from "@/lib/mcp/local-day";
import { cn } from "@/lib/utils";
import { TaskDate } from "./task-date";
import { useTaskOffline } from "./task-dialog";
import { TaskRowMenu } from "./task-row-menu";
import { TaskTransitionDialog, taskTransitionIntent, type TaskTransition } from "./task-transition";
import {
  isClosedTask,
  localDay,
  localizedState,
  taskChildren,
  taskDescendants,
  taskIdentifier,
} from "./task-views";
import { WorkDuration } from "./time-report-records";
import { useTrackingTimer } from "./tracking-timer";
import { useTrackingToday } from "./tracking-today";
import { trackingDayTotals, type TrackingDaySlice } from "./tracking-today-model";
import { planClock } from "./week-plan-model";

type ProjectRow = {
  identifier: string;
  state?: TimeTaskState;
  toggleStatus?: () => void;
  writable: boolean;
  busy: boolean;
  plans: TimePlan[];
  planUnavailable: boolean;
  planLoading: boolean;
  work?: number;
  workUnavailable: boolean;
  today: string;
};
const ProjectRowContext = createContext<((task: TimeTask) => ProjectRow) | null>(null);

function groupByTask<T>(items: readonly T[] | undefined, taskId: (item: T) => string | null) {
  const groups = new Map<string | null, T[]>();
  items?.forEach((item) => {
    const id = taskId(item);
    const group = groups.get(id) ?? [];
    group.push(item);
    groups.set(id, group);
  });
  return groups;
}

export function ProjectTaskRowsProvider({
  data,
  children,
}: {
  data: TimeWorkspace;
  children: React.ReactNode;
}) {
  const t = useTranslations("time.task");
  const offline = useTaskOffline();
  const tracking = useTrackingTimer();
  const workspaceId = data.workspace.id;
  const query = useTimeTasks(workspaceId);
  const features = useTimeTaskFeatures(workspaceId);
  const featureMutation = useTimeTaskFeatureMutation(workspaceId);
  const mutation = useTimeTaskMutation(workspaceId);
  const [transition, setTransition] = useState<TaskTransition>();
  const [completionId, setCompletionId] = useState<string>();
  const [now, setNow] = useState(Date.now);
  useEffect(
    () => {
      const timer = window.setInterval(() => setNow(Date.now()), 30_000);
      return () => window.clearInterval(timer);
    },
    // Stryker disable next-line ArrayDeclaration: a constant dependency leaves the effect and its cleanup tied to the same mounts.
    [],
  );
  const today = localDay(new Date(now), data.settings.time_zone ?? data.workspace.time_zone);
  const plans = useTimePlans(workspaceId, { memberId: data.me.id, openOnly: true });
  const work = useTrackingToday(tracking?.show ? workspaceId : undefined, data.me.id, today);
  const planGroups = groupByTask(
    plans.data?.filter((plan) => !plan.hidden_by_series),
    (plan) => plan.task_id,
  );
  const workGroups = groupByTask<TrackingDaySlice>(
    work.slices,
    ({ record }) => record.session.task_id,
  );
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
  const blockers = groupByTask(
    features.data?.relations.filter((relation) => relation.type === "blocks"),
    (relation) => relation.related_task_id,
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
        blockers.get(item.id)?.flatMap((relation) => {
          const blocker = taskById.get(relation.task_id);
          return blocker && !blocker.archived_at && !isClosedTask(stateById.get(blocker.state_id))
            ? [`${identifier(blocker)} · ${blocker.title}`]
            : [];
        }) ?? [],
    });
    if (intent.family || intent.blockers.length) setTransition(intent);
    else void apply(intent);
  }

  function projectRow(task: TimeTask): ProjectRow {
    const state = stateById.get(task.state_id);
    const writable =
      canWrite && !query.isError && !task.archived_at && activeTeams.has(task.team_id);
    const next =
      writable && !state?.is_duplicate_state && features.data && !features.isError
        ? states?.find(
            (candidate) =>
              candidate.team_id === task.team_id &&
              candidate.is_type_default &&
              candidate.type === (isClosedTask(state) ? "unstarted" : "completed"),
          )
        : undefined;
    return {
      identifier: identifier(task),
      state,
      writable,
      busy: busy || offline,
      today,
      toggleStatus: next ? () => requestStatus(task, next) : undefined,
      plans: nearestPlans(planGroups.get(task.id) ?? [], now),
      planUnavailable: plans.isError,
      planLoading: plans.isPending,
      work: work.query.isSuccess
        ? trackingDayTotals(workGroups.get(task.id) ?? [], work.now).actual
        : undefined,
      workUnavailable: work.query.isError,
    };
  }

  return (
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
  );
}

function nearestPlans(plans: TimePlan[], now: number) {
  return plans
    .map((plan) => ({
      plan,
      start: Date.parse(plan.starts_at ?? localDayStartUtc(plan.plan_date, plan.time_zone)),
    }))
    .sort(
      (a, b) =>
        Math.abs(a.start - now) - Math.abs(b.start - now) ||
        a.start - b.start ||
        a.plan.sort_order - b.plan.sort_order ||
        a.plan.id.localeCompare(b.plan.id),
    )
    .map(({ plan }) => plan);
}

function formatTimedPlan(startsAt: string, duration: number | null, zone: string) {
  const start = planClock(startsAt, zone);
  return duration ? `${start}–${planClock(Date.parse(startsAt) + duration * 60_000, zone)}` : start;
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
  const projectRow = useContext(ProjectRowContext);
  const row: ProjectRow = projectRow
    ? projectRow(task)
    : {
        identifier: taskIdentifier(task, data.teams.find((team) => team.id === task.team_id)?.key),
        writable: false,
        busy: false,
        plans: [],
        planUnavailable: false,
        planLoading: false,
        workUnavailable: false,
        today: "",
      };
  const t = useTranslations("time.task");
  const common = useTranslations("common");
  const format = useFormatter();
  const trackingText = useTranslations("time.tracking");
  const planner = useTranslations("time.planner");
  const tracking = useTrackingTimer();
  const canceled = Boolean(task.canceled_at || row.state?.type === "canceled");
  const closed = canceled || Boolean(task.completed_at || isClosedTask(row.state));
  const StatusIcon = canceled ? CircleX : closed ? CheckCircle2 : Circle;
  const statusLabel = row.state
    ? localizedState(row.state, (key) => t(`workflow.${key}`))
    : t("unknownStatus");
  const timer = tracking?.query.data;
  const state = timer?.state;
  const group = timer?.sessions.filter(
    (session) =>
      !session.finished_at &&
      !session.deleted_at &&
      session.parallel_group_id === state?.parallel_group_id,
  );
  const current = group?.some((session) => session.task_id === task.id);
  const count = group?.length ?? 0;
  const timerAction = state?.status === "running" ? "pause" : "resume";
  const groupLabel = { pause: "pauseAll", resume: "resumeAll" } as const;
  const timerName = current ? (count > 1 ? groupLabel[timerAction] : timerAction) : "start";
  const [plan] = row.plans;

  function toggleTimer(controls: NonNullable<typeof tracking>) {
    if (current) {
      void controls.run({ type: timerAction });
      return;
    }
    const mode = state ? "switch" : "start";
    const todayPlans = row.plans.filter((slot) => slot.plan_date === row.today);
    if (state?.status === "paused" || closed || todayPlans.length > 1) {
      controls.open({ kind: "picker", mode, target: { taskId: task.id } });
      return;
    }
    const [slot] = todayPlans;
    const action: TrackingTimerAction = { type: mode, task_id: task.id };
    if (slot) action.plan_id = slot.id;
    void controls.run(action);
  }

  const edit = row.writable ? onEdit : undefined;

  return (
    <div className="grid min-w-0 grid-cols-[auto_auto_minmax(0,1fr)_auto] items-center gap-x-1 border-b py-0.5 sm:grid-cols-[auto_auto_minmax(0,1fr)_minmax(8rem,auto)_5rem_auto] sm:gap-x-2">
      <Button
        type="button"
        size="icon"
        variant="ghost"
        className="size-11 sm:size-9"
        title={statusLabel}
        aria-label={t(closed ? "reopenTask" : "completeTask", { title: task.title })}
        disabled={!row.toggleStatus || row.busy}
        onClick={row.toggleStatus}
      >
        <StatusIcon
          aria-hidden
          className={cn(
            canceled ? "text-destructive" : closed && "text-teal-700 dark:text-teal-400",
          )}
        />
      </Button>
      {tracking?.show ? (
        <Button
          type="button"
          size="icon"
          variant="ghost"
          className="size-11 sm:size-9"
          aria-label={`${trackingText(timerName)} · ${task.title}`}
          disabled={
            row.busy ||
            tracking.pending ||
            !timer ||
            (!current && (!row.writable || row.planUnavailable || row.planLoading))
          }
          onClick={() => toggleTimer(tracking)}
        >
          {current && timerAction === "pause" ? <Pause aria-hidden /> : <Play aria-hidden />}
        </Button>
      ) : (
        <span aria-hidden />
      )}
      <button
        type="button"
        data-project-task-title={task.id}
        aria-label={`${row.identifier} ${task.title}`}
        onClick={onOpen}
        className="flex min-w-0 flex-wrap items-baseline gap-x-2 rounded px-1 py-1 sm:py-2 text-left hover:bg-muted/70 focus-visible:outline-2 focus-visible:outline-ring"
      >
        <span className="order-last break-all font-mono text-xs text-muted-foreground sm:order-none">
          {row.identifier}
        </span>
        <span className={cn("min-w-0 break-words text-sm font-medium", closed && "line-through")}>
          {task.title}
        </span>
        {closed && <span className="text-xs text-muted-foreground">{statusLabel}</span>}
      </button>
      <div className="col-span-3 col-start-1 row-start-2 flex min-w-0 flex-wrap items-center gap-x-2 px-1 text-xs text-muted-foreground sm:col-span-1 sm:col-start-4 sm:row-start-1 sm:justify-end">
        {task.due_date && (
          <span>
            {t("dueDate")} <TaskDate date={task.due_date} />
          </span>
        )}
        {row.planUnavailable ? (
          <span className="text-destructive">{planner("loadError")}</span>
        ) : row.planLoading ? (
          common("loading")
        ) : plan ? (
          <span>
            <TaskDate date={plan.plan_date} /> ·{" "}
            {plan.starts_at
              ? formatTimedPlan(plan.starts_at, plan.duration_minutes, plan.time_zone)
              : planner(plan.time_mode === "all_day" ? "allDay" : "noTime")}
            {row.plans.length > 1 && (
              <button
                className="ml-1 rounded px-1 underline"
                type="button"
                onClick={onOpen}
                aria-label={`${t("openTask")} · ${task.title}`}
              >
                +{row.plans.length - 1}
              </button>
            )}
          </span>
        ) : (
          !task.due_date && <span aria-hidden>—</span>
        )}
      </div>
      {tracking?.show && (
        <div className="col-start-4 row-start-2 px-1 text-right text-xs tabular-nums text-muted-foreground sm:col-span-1 sm:col-start-5 sm:row-start-1">
          {row.workUnavailable ? (
            <span className="text-destructive">{trackingText("recordUnavailable")}</span>
          ) : row.work === undefined ? (
            common("loading")
          ) : (
            <span title={trackingText("today")}>
              {row.work < 60 ? (
                format.number(row.work, { style: "unit", unit: "second", unitDisplay: "narrow" })
              ) : (
                <WorkDuration seconds={row.work} />
              )}
            </span>
          )}
        </div>
      )}
      <div className="col-start-4 row-start-1 flex items-center sm:col-start-6">
        {edit && (
          <Button
            type="button"
            size="icon"
            variant="ghost"
            className="hidden sm:inline-flex sm:size-9"
            disabled={row.busy}
            aria-label={`${t("edit")} ${task.title}`}
            onClick={edit}
          >
            <Pencil aria-hidden />
          </Button>
        )}
        <TaskRowMenu
          task={task}
          busy={row.busy}
          actions={[
            { label: t("openTask"), run: onOpen },
            edit ? { label: t("edit"), run: edit } : undefined,
          ]}
        />
      </div>
    </div>
  );
}
