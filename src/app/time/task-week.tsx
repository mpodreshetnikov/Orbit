"use client";

import React, { useState } from "react";
import { useTranslations } from "next-intl";
import { CalendarPlus, Goal, Repeat2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  TimeGoalError,
  useTimeGoalActions,
  useTimeGoalPeriods,
  type TimeGoalPeriod,
} from "@/hooks/use-time-goals";
import { useTimePlans } from "@/hooks/use-time-plans";
import type { TimeTask } from "@/hooks/use-time-tasks";
import type { TimeWorkspace } from "@/hooks/use-time-workspace";
import { TaskDate } from "./task-date";
import { TaskSelect } from "./task-dialog";
import { PlanSlotClock } from "./week-plan-day";
import type { PlanEditorTarget } from "./week-plan-editor";

export type OpenTaskGoal = (goalId: string, weekStart: string, projectId: string) => void;

export function taskCanJoinGoal(task: TimeTask) {
  return Boolean(task.project_id && !task.archived_at && !task.completed_at && !task.canceled_at);
}

export function TaskGoalDialog({
  data,
  tasks,
  monday,
  onClose,
}: {
  data: TimeWorkspace;
  tasks: TimeTask[];
  monday: string;
  onClose: () => void;
}) {
  const t = useTranslations("time.taskWeek");
  const common = useTranslations("common");
  const [goalId, setGoalId] = useState("");
  const projectId = tasks[0]?.project_id;
  const valid =
    Boolean(projectId) &&
    tasks.every((task) => task.project_id === projectId && taskCanJoinGoal(task));
  const query = useTimeGoalPeriods(valid ? data.workspace.id : null, { weekStart: monday });
  const { applyGoalAction } = useTimeGoalActions(data.workspace.id);
  const goals = (query.data ?? []).filter(
    (goal) => goal.project_id === projectId && goal.week_start === monday && !goal.period_closed_at,
  );
  const goal = goals.find((item) => item.id === goalId);
  const [error, setError] = useState<"saveError" | "stale">();

  return (
    <Dialog open onOpenChange={(open) => !open && !applyGoalAction.isPending && onClose()}>
      <DialogContent className="w-[calc(100%-1.5rem)] rounded-xl">
        <DialogHeader>
          <DialogTitle>{t("attachGoal")}</DialogTitle>
          <DialogDescription>{t("attachHint", { count: tasks.length })}</DialogDescription>
        </DialogHeader>
        {!valid ? (
          <p role="status" className="text-sm text-muted-foreground">
            {t("sameProject")}
          </p>
        ) : query.isPending ? (
          <p role="status">{common("loading")}</p>
        ) : query.isError ? (
          <p role="alert" className="text-sm text-destructive">
            {t("loadError")}
          </p>
        ) : goals.length ? (
          <form
            className="grid gap-4"
            onSubmit={(event) => {
              event.preventDefault();
              if (!goal || applyGoalAction.isPending) return;
              setError(undefined);
              void applyGoalAction
                .mutateAsync({
                  goalId: goal.id,
                  revision: goal.revision,
                  action: "include",
                  taskIds: tasks.map(({ id }) => id),
                })
                .then(onClose)
                .catch((failure) =>
                  setError(
                    failure instanceof TimeGoalError && failure.code === "PT409"
                      ? "stale"
                      : "saveError",
                  ),
                );
            }}
          >
            <TaskSelect
              label={t("weeklyGoal")}
              value={goalId}
              onChange={(event) => {
                setGoalId(event.target.value);
                setError(undefined);
              }}
              required
            >
              <option value="">{t("chooseGoal")}</option>
              {goals.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.title}
                </option>
              ))}
            </TaskSelect>
            {error && (
              <p role="alert" className="text-sm text-destructive">
                {t(error)}
              </p>
            )}
            <div className="flex justify-end gap-2">
              <Button
                variant="outline"
                type="button"
                onClick={onClose}
                disabled={applyGoalAction.isPending}
              >
                {common("cancel")}
              </Button>
              <Button disabled={!goal || applyGoalAction.isPending}>{t("attachGoal")}</Button>
            </div>
          </form>
        ) : (
          <p className="text-sm text-muted-foreground">{t("noOpenGoals")}</p>
        )}
      </DialogContent>
    </Dialog>
  );
}

function GoalTitle({ goal, onOpenGoal }: { goal: TimeGoalPeriod; onOpenGoal?: OpenTaskGoal }) {
  const t = useTranslations("time.taskWeek");
  const title = <span className="break-words font-medium">{goal.title}</span>;
  if (onOpenGoal)
    return (
      <button
        type="button"
        className="text-left underline-offset-2 hover:underline"
        onClick={() => onOpenGoal(goal.id, goal.week_start, goal.project_id)}
      >
        {title}
      </button>
    );
  return (
    <details className="min-w-0">
      <summary className="cursor-pointer">{title}</summary>
      <div className="mt-1 grid gap-1 break-words text-xs text-muted-foreground">
        <p>
          {t(`status.${goal.status}`)} ·{" "}
          {t("progress", { done: goal.completedTaskIds.length, total: goal.taskIds.length })}
        </p>
        {goal.success_criterion && <p>{goal.success_criterion}</p>}
        {goal.outcome_note && <p>{goal.outcome_note}</p>}
      </div>
    </details>
  );
}

function TaskGoalHistory({
  workspaceId,
  taskId,
  monday,
  onOpenGoal,
}: {
  workspaceId: string;
  taskId: string;
  monday: string;
  onOpenGoal?: OpenTaskGoal;
}) {
  const t = useTranslations("time.taskWeek");
  const common = useTranslations("common");
  const query = useTimeGoalPeriods(workspaceId, { taskId });
  if (query.isPending) return <p role="status">{common("loading")}</p>;
  if (query.isError)
    return (
      <p role="alert" className="text-destructive">
        {t("loadError")}
      </p>
    );
  const history = (query.data ?? [])
    .filter((goal) => goal.week_start !== monday)
    .sort((a, b) => b.week_start.localeCompare(a.week_start));
  if (!history.length) return <p className="text-muted-foreground">{t("noHistory")}</p>;
  return (
    <ul className="grid gap-2">
      {history.map((goal) => (
        <li key={goal.id} className="grid min-w-0">
          <GoalTitle goal={goal} onOpenGoal={onOpenGoal} />
          <TaskDate date={goal.week_start} className="text-xs text-muted-foreground" />
        </li>
      ))}
    </ul>
  );
}

export function TaskWeekPanel({
  data,
  task,
  monday,
  today,
  canEdit,
  onSchedule,
  onAttach,
  onRepeat,
  onOpenGoal,
}: {
  data: TimeWorkspace;
  task: TimeTask;
  monday: string;
  today: string;
  canEdit?: boolean;
  onSchedule?: (target: PlanEditorTarget) => void;
  onAttach?: () => void;
  onRepeat?: () => void;
  onOpenGoal?: OpenTaskGoal;
}) {
  const t = useTranslations("time.taskWeek");
  const repeatText = useTranslations("time.repeat");
  const common = useTranslations("common");
  const [historyOpen, setHistoryOpen] = useState(false);
  const [error, setError] = useState<"saveError" | "stale">();
  const workspaceId = data.workspace.id;
  const plans = useTimePlans(workspaceId, { taskId: task.id, from: today });
  const goals = useTimeGoalPeriods(task.project_id ? workspaceId : null, { weekStart: monday });
  const { applyGoalAction } = useTimeGoalActions(workspaceId);
  const current = (goals.data ?? []).filter(
    (goal) =>
      goal.project_id === task.project_id &&
      (goal.taskIds.includes(task.id) ||
        goal.taskBindings.some((entry) => entry.task_id === task.id && entry.mode === "exclude")),
  );

  function change(goal: TimeGoalPeriod, action: "exclude" | "clear") {
    setError(undefined);
    void applyGoalAction
      .mutateAsync({ goalId: goal.id, revision: goal.revision, action, taskIds: [task.id] })
      .catch((failure) =>
        setError(
          failure instanceof TimeGoalError && failure.code === "PT409" ? "stale" : "saveError",
        ),
      );
  }

  return (
    <section className="grid gap-3 rounded-lg border p-3 text-sm" aria-label={t("planning")}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-semibold">{t("planning")}</h3>
        <div className="flex flex-wrap gap-2">
          {onSchedule && (
            <Button
              size="sm"
              variant="outline"
              onClick={() => onSchedule({ date: today, taskId: task.id })}
            >
              <CalendarPlus aria-hidden />
              {t("schedule")}
            </Button>
          )}
          {onRepeat && (
            <Button size="sm" variant="outline" onClick={onRepeat}>
              <Repeat2 aria-hidden />
              {repeatText("repeat")}
            </Button>
          )}
          {onAttach && (
            <Button size="sm" variant="outline" onClick={onAttach}>
              <Goal aria-hidden />
              {t("attachGoal")}
            </Button>
          )}
        </div>
      </div>
      {plans.isError && (
        <p role="alert" className="text-destructive">
          {t("planLoadError")}
        </p>
      )}
      {!!plans.data?.length && (
        <ul className="grid gap-1" aria-label={t("plannedSlots")}>
          {plans.data.slice(0, 5).map((plan) => (
            <li
              key={plan.id}
              className="flex flex-wrap items-center gap-x-1.5 text-muted-foreground"
            >
              <TaskDate date={plan.plan_date} /> · <PlanSlotClock plan={plan} />
            </li>
          ))}
          {plans.data.length > 5 && (
            <li className="text-muted-foreground">
              {t("moreSlots", { count: plans.data.length - 5 })}
            </li>
          )}
        </ul>
      )}
      {task.project_id && (
        <div className="grid gap-1.5">
          <h4 className="font-medium">{t("currentGoals")}</h4>
          {goals.isPending ? (
            <p role="status">{common("loading")}</p>
          ) : goals.isError ? (
            <p role="alert" className="text-destructive">
              {t("loadError")}
            </p>
          ) : current.length ? (
            <ul className="grid gap-1.5">
              {current.map((goal) => {
                const excluded = goal.taskBindings.some(
                  (entry) => entry.task_id === task.id && entry.mode === "exclude",
                );
                return (
                  <li key={goal.id} className="flex flex-wrap items-center justify-between gap-1">
                    <GoalTitle goal={goal} onOpenGoal={onOpenGoal} />
                    {excluded && (
                      <span className="text-xs text-muted-foreground">{t("excluded")}</span>
                    )}
                    {canEdit && (!excluded || !goal.period_closed_at) && (
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={applyGoalAction.isPending}
                        onClick={() => change(goal, excluded ? "clear" : "exclude")}
                      >
                        {t(excluded ? "clearExclusion" : "unbind")}
                      </Button>
                    )}
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="text-muted-foreground">{t("noCurrentGoals")}</p>
          )}
          {error && (
            <p role="alert" className="text-destructive">
              {t(error)}
            </p>
          )}
        </div>
      )}
      <details onToggle={(event) => setHistoryOpen(event.currentTarget.open)}>
        <summary className="cursor-pointer font-medium">{t("history")}</summary>
        {historyOpen && (
          <div className="mt-2">
            <TaskGoalHistory
              workspaceId={workspaceId}
              taskId={task.id}
              monday={monday}
              onOpenGoal={onOpenGoal}
            />
          </div>
        )}
      </details>
    </section>
  );
}
