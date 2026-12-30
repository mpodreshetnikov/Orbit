"use client";

import React, { useEffect, useRef, useState, type FormEvent } from "react";
import { useFormatter, useLocale, useTranslations } from "next-intl";
import {
  CalendarClock,
  CalendarDays,
  Check,
  ChevronLeft,
  ChevronRight,
  List,
  Plus,
  Target,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { useTimeCatalog } from "@/hooks/use-time-catalog";
import { useTimeGoalPeriods } from "@/hooks/use-time-goals";
import { useTimePlannerMemberZone } from "@/hooks/use-time-planner-member-zone";
import {
  plannerDefaults,
  TimePlanError,
  useTimePlannerPreferences,
  useTimePlanMutation,
  useTimePlans,
  type TimePlan,
} from "@/hooks/use-time-plans";
import { useTimeTaskFeatureMutation } from "@/hooks/use-time-task-features";
import {
  TimeTaskError,
  useTimeTaskMutation,
  useTimeTasks,
  type TimeTask,
} from "@/hooks/use-time-tasks";
import type { TimeWorkspace } from "@/hooks/use-time-workspace";
import { TaskTransitionDialog, type TaskTransition } from "./task-transition";
import { localDay, taskChildren, taskDescendants } from "./task-views";
import { buildTodaySections, isOpenTodayTask } from "./today-model";
import { TodayOverdue } from "./today-overdue";
import { TodayScale } from "./today-scale";
import { TrackingAddTimeButton } from "./tracking-entry";
import { TrackingDayLoad, TrackingTodayRecords, useTrackingToday } from "./tracking-today";
import { PlanDayList, PlanDayLoad, type PlanCommand } from "./week-plan-day";
import { WeekPlanEditor, plannerSelectClass, type PlanEditorTarget } from "./week-plan-editor";
import {
  makePlanSlots,
  planTotals,
  shiftPlanDate,
  sortPlanSlots,
  weekDates,
} from "./week-plan-model";

export function TimeToday({ data }: { data: TimeWorkspace }) {
  const t = useTranslations("time.today");
  const common = useTranslations("common");
  const goalText = useTranslations("time.goals");
  const plannerText = useTranslations("time.planner");
  const format = useFormatter();
  const locale = useLocale();
  const workspaceId = data.workspace.id;
  const [pickedMember, setPickedMember] = useState(data.me.id);
  const [selectedDate, setSelectedDate] = useState<string>();
  const [now, setNow] = useState(() => new Date());
  const [view, setView] = useState<"list" | "scale">("list");
  const [goalId, setGoalId] = useState("");
  const [editor, setEditor] = useState<PlanEditorTarget>();
  const [review, setReview] = useState(false);
  const [dueTask, setDueTask] = useState<TimeTask>();
  const [transition, setTransition] = useState<TaskTransition>();
  const [notice, setNotice] = useState<"saveError" | "stale">();
  const requests = useRef(new Map<string, string>());
  useEffect(() => {
    const interval = window.setInterval(() => setNow(new Date()), 30_000);
    return () => window.clearInterval(interval);
  }, []);

  const myTeams = data.links.filter((link) => link.member_id === data.me.id);
  const myTeamIds = new Set(myTeams.map((link) => link.team_id));
  const teamAdmins = new Set(
    myTeams.filter((link) => link.team_role === "team_admin").map((link) => link.team_id),
  );
  const teammateIds = new Set(
    data.links.filter((link) => myTeamIds.has(link.team_id)).map((link) => link.member_id),
  );
  const teammates = [
    data.me,
    ...data.members.filter(
      (member) =>
        member.id !== data.me.id &&
        member.kind === "human" &&
        member.status === "active" &&
        teammateIds.has(member.id),
    ),
  ];
  const memberId = teammates.some((member) => member.id === pickedMember)
    ? pickedMember
    : data.me.id;
  const self = memberId === data.me.id;
  const memberZone = useTimePlannerMemberZone(workspaceId, self ? undefined : memberId);
  const zone = self ? (data.settings.time_zone ?? data.workspace.time_zone) : memberZone.data;
  const today = localDay(now, zone ?? data.workspace.time_zone);
  const date = selectedDate ?? today;
  const [weekStart, , , , , , weekEnd] = weekDates(date);
  const preferences = useTimePlannerPreferences(workspaceId, self ? memberId : "");
  const prefs = preferences.data ?? plannerDefaults;
  const planQuery = useTimePlans(workspaceId, {
    memberId: zone ? memberId : undefined,
    from: date,
    to: date,
  });
  const openPlans = useTimePlans(workspaceId, {
    memberId: zone ? memberId : undefined,
    openOnly: true,
  });
  const taskQuery = useTimeTasks(workspaceId);
  const catalog = useTimeCatalog(workspaceId);
  const goals = useTimeGoalPeriods(zone ? workspaceId : null, { weekStart });
  const mutation = useTimePlanMutation(workspaceId);
  const dates = useTimeTaskMutation(workspaceId);
  const completion = useTimeTaskFeatureMutation(workspaceId);
  const tasks = taskQuery.data?.tasks ?? [];
  const plans = planQuery.data ?? [];
  const selectedGoal = goals.data?.find((goal) => goal.id === goalId);
  const goalTasks = new Set(selectedGoal?.taskIds);
  const visiblePlans = selectedGoal
    ? plans.filter((plan) => plan.task_id && goalTasks.has(plan.task_id))
    : plans;
  const trackingEnabled = Boolean(data.settings.show_time_tracking && zone);
  const actual = useTrackingToday(trackingEnabled ? workspaceId : undefined, memberId, date);
  const visibleActual = selectedGoal
    ? actual.slices.filter(
        ({ record }) => record.session.task_id && goalTasks.has(record.session.task_id),
      )
    : actual.slices;
  const entries = makePlanSlots(visiblePlans, data, taskQuery.data, catalog.data);
  const visibleSlots = sortPlanSlots(entries, prefs.planner_sort, locale);
  const timedSort =
    preferences.data && preferences.data !== plannerDefaults ? prefs.planner_sort : "time";
  const timedSlots = sortPlanSlots(
    entries.filter((slot) => slot.plan.time_mode === "timed"),
    timedSort,
    locale,
  );
  const {
    overdue,
    datedTasks,
    goalTasks: unscheduledGoals,
  } = buildTodaySections({
    tasks,
    goals: (selectedGoal ? [selectedGoal] : (goals.data ?? [])).filter(
      (goal) => goal.status === "in_progress",
    ),
    plans: openPlans.data ?? [],
    date,
    today,
    memberId,
  });
  const overdueSlots = makePlanSlots(overdue, data, taskQuery.data, catalog.data);
  const load = planTotals(plans);
  const writableTeamIds = new Set(
    data.teams.filter((team) => myTeamIds.has(team.id) && !team.archived_at).map((team) => team.id),
  );
  const memberTeams = new Set(
    data.links.filter((link) => link.member_id === memberId).map((link) => link.team_id),
  );
  const canWrite = data.me.role !== "guest" && data.me.kind === "human";
  const canSchedule = (teamId: string) =>
    canWrite &&
    writableTeamIds.has(teamId) &&
    memberTeams.has(teamId) &&
    (self || teamAdmins.has(teamId));
  const canAdd = [...writableTeamIds].some(canSchedule);
  const busy = mutation.isPending || dates.isPending || completion.isPending;
  const pending =
    !zone ||
    planQuery.isPending ||
    openPlans.isPending ||
    taskQuery.isPending ||
    catalog.isPending ||
    goals.isPending;
  const failed =
    (!self && memberZone.isError) ||
    planQuery.isError ||
    openPlans.isError ||
    taskQuery.isError ||
    catalog.isError ||
    goals.isError;

  function setDay(value: string) {
    if (!value) return;
    if (weekDates(value)[0] !== weekStart) setGoalId("");
    setSelectedDate(value === today ? undefined : value);
  }
  function openPlan(target: PlanEditorTarget) {
    setNotice(undefined);
    setEditor({ ...target, memberId });
  }
  function showError(error: unknown) {
    setNotice(
      (error instanceof TimePlanError || error instanceof TimeTaskError) && error.code === "PT409"
        ? "stale"
        : "saveError",
    );
  }
  function act(plan: TimePlan, command: PlanCommand) {
    setNotice(undefined);
    mutation.mutate({ type: "apply", plan, change: { type: command } }, { onError: showError });
  }
  function schedule(task: TimeTask) {
    if (!canSchedule(task.team_id)) return;
    if (date < today) return openPlan({ date, taskId: task.id });
    const key = `${memberId}:${date}:${task.id}`;
    const requestId = requests.current.get(key) ?? crypto.randomUUID();
    requests.current.set(key, requestId);
    setNotice(undefined);
    mutation.mutate(
      {
        type: "create",
        requestId,
        fields: {
          kind: "task",
          member_id: memberId,
          task_id: task.id,
          plan_date: date,
          time_mode: "date_only",
        },
      },
      { onError: showError, onSuccess: () => requests.current.delete(key) },
    );
  }
  async function complete(task: TimeTask, mode?: "parent" | "all") {
    if (!canWrite || !writableTeamIds.has(task.team_id)) return;
    const state = taskQuery.data?.states.find(
      (state) =>
        state.team_id === task.team_id && state.type === "completed" && state.is_type_default,
    );
    if (!state) return;
    setNotice(undefined);
    try {
      await completion.mutateAsync({
        type: "complete",
        taskId: task.id,
        revision: task.revision,
        stateId: state.id,
        mode,
      });
      setTransition(undefined);
    } catch (error) {
      if (error instanceof TimeTaskError && error.code === "PT422") {
        setTransition({
          task,
          state,
          family: true,
          openCount: taskDescendants(task.id, taskChildren(tasks)).filter(isOpenTodayTask).length,
          blockers: [],
        });
      } else showError(error);
    }
  }
  function retry() {
    if (!self && memberZone.isError) void memberZone.refetch();
    if (zone)
      void Promise.all([
        planQuery.refetch(),
        openPlans.refetch(),
        taskQuery.refetch(),
        catalog.refetch(),
        goals.refetch(),
      ]);
  }
  const taskControls = {
    busy,
    canSchedule,
    date: date === today ? t("forToday") : t("forDay"),
    schedule,
    onOpen: (task: TimeTask) => openPlan({ date, taskId: task.id }),
  };
  const slotControls = {
    onOpen: openPlan,
    onAction: act,
    onCompleteTask: (task: TimeTask) => void complete(task),
    pending: busy,
  };
  const dated = (value: string, style: "long" | "medium" = "medium") =>
    format.dateTime(new Date(`${value}T00:00:00Z`), { dateStyle: style, timeZone: "UTC" });

  return (
    <section aria-labelledby="today-heading" className="space-y-5">
      <header className="flex min-w-0 flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 id="today-heading" className="text-2xl font-semibold tracking-tight">
            {t("heading")}
          </h2>
          {teammates.length === 1 && <p className="text-sm text-muted-foreground">{t("myPlan")}</p>}
        </div>
        <div className="flex min-w-0 flex-wrap items-end gap-2">
          {teammates.length > 1 && (
            <label className="grid max-w-48 min-w-0 gap-1 text-xs font-medium">
              {t("member")}
              <select
                className={plannerSelectClass}
                value={memberId}
                onChange={(event) => {
                  setPickedMember(event.target.value);
                  setSelectedDate(undefined);
                  setGoalId("");
                  setNotice(undefined);
                }}
              >
                {teammates.map((member) => (
                  <option key={member.id} value={member.id}>
                    {member.id === data.me.id ? t("myPlan") : member.display_name}
                  </option>
                ))}
              </select>
            </label>
          )}
          {canAdd && zone && (
            <Button onClick={() => openPlan({ date })} disabled={busy}>
              <Plus aria-hidden />
              {t("add")}
            </Button>
          )}
          {self && canWrite && trackingEnabled && <TrackingAddTimeButton data={data} date={date} />}
        </div>
      </header>
      {zone && (
        <div className="flex flex-wrap items-center gap-1.5">
          <Button
            type="button"
            size="icon"
            variant="outline"
            aria-label={t("previous")}
            onClick={() => setDay(shiftPlanDate(date, -1))}
          >
            <ChevronLeft aria-hidden />
          </Button>
          <label className="relative flex h-9 min-w-0 items-center gap-2 rounded-md border px-2.5 text-sm font-medium focus-within:ring-2 focus-within:ring-ring">
            <CalendarDays className="size-4 shrink-0 text-muted-foreground" aria-hidden />
            <span className="truncate" aria-current={date === today ? "date" : undefined}>
              {dated(date, "long")}
            </span>
            <input
              type="date"
              aria-label={t("selectedDay")}
              value={date}
              onChange={(event) => setDay(event.target.value)}
              className="absolute inset-0 size-full cursor-pointer opacity-0 [&::-webkit-calendar-picker-indicator]:absolute [&::-webkit-calendar-picker-indicator]:inset-0 [&::-webkit-calendar-picker-indicator]:size-full [&::-webkit-calendar-picker-indicator]:cursor-pointer"
            />
          </label>
          <Button
            type="button"
            size="icon"
            variant="outline"
            aria-label={t("next")}
            onClick={() => setDay(shiftPlanDate(date, 1))}
          >
            <ChevronRight aria-hidden />
          </Button>
          {date !== today && (
            <Button variant="ghost" onClick={() => setDay(today)}>
              {t("jumpToday")}
            </Button>
          )}
        </div>
      )}
      {pending && !failed && (
        <p role="status" className="text-sm text-muted-foreground">
          {common("loading")}
        </p>
      )}
      {failed && (
        <div className="flex flex-wrap items-center gap-2">
          <p role="alert" className="text-sm text-destructive">
            {t("loadError")}
          </p>
          <Button variant="outline" onClick={retry}>
            {common("retry")}
          </Button>
        </div>
      )}
      {!pending && !failed && zone && (
        <>
          <details
            key={`${memberId}:${weekStart}:${prefs.today_goals_collapsed}`}
            open={!prefs.today_goals_collapsed}
            className="rounded-lg border bg-card px-3 py-2"
            onToggle={(event) => {
              const collapsed = !event.currentTarget.open;
              if (self && preferences.data && prefs.today_goals_collapsed !== collapsed) {
                mutation.mutate(
                  { type: "preferences", patch: { today_goals_collapsed: collapsed } },
                  { onError: showError },
                );
              }
            }}
          >
            <summary className="cursor-pointer rounded-sm text-sm font-medium focus-visible:outline-ring">
              {t("weeklyGoals", { count: goals.data?.length ?? 0 })}{" "}
              <span className="font-normal text-muted-foreground">
                · {dated(weekStart)} – {dated(weekEnd)}
              </span>
            </summary>
            {goals.data?.length ? (
              <ul className="mt-2 grid gap-1 border-t pt-2">
                {goals.data.map((goal) => (
                  <li key={goal.id} className="flex min-w-0 items-center gap-2 text-sm">
                    <Target
                      className="size-4 shrink-0 text-teal-700 dark:text-teal-300"
                      aria-hidden
                    />
                    <button
                      type="button"
                      className="min-w-0 break-words text-start underline-offset-2 hover:underline"
                      onClick={() => setGoalId(goalId === goal.id ? "" : goal.id)}
                    >
                      {goal.title}
                    </button>
                    <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
                      {goal.taskIds.length
                        ? `${goal.completedTaskIds.length}/${goal.taskIds.length}`
                        : goalText(`status.${goal.status}`)}
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-2 text-sm text-muted-foreground">{t("noGoals")}</p>
            )}
          </details>
          <div className="grid min-w-0 gap-3 rounded-lg border bg-card px-3 py-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center">
            {trackingEnabled ? (
              <TrackingDayLoad
                slices={actual.slices}
                now={actual.now}
                planned={load.minutes}
                goal={self ? prefs.goal_minutes : undefined}
                pending={actual.query.isPending}
                failed={actual.query.isError}
              />
            ) : (
              <PlanDayLoad plans={plans} goal={self ? prefs.goal_minutes : undefined} />
            )}
            <div className="flex flex-wrap items-center gap-2 text-sm tabular-nums">
              <span>{t("done", { count: load.done })}</span>
              <span aria-hidden>·</span>
              <span>{t("left", { count: load.total - load.done })}</span>
              {overdueSlots.length > 0 && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="text-amber-900 dark:text-amber-200"
                  onClick={() => setReview(true)}
                >
                  {t("overdueCount", { count: overdueSlots.length })}
                </Button>
              )}
            </div>
          </div>
          {notice && (
            <p role="alert" className="text-sm text-destructive">
              {t(notice)}
            </p>
          )}
          <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
            <div
              className="inline-flex rounded-lg bg-muted p-1"
              role="group"
              aria-label={t("display")}
            >
              <Button
                type="button"
                size="sm"
                variant="ghost"
                aria-pressed={view === "list"}
                className="aria-pressed:bg-background"
                onClick={() => setView("list")}
              >
                <List aria-hidden />
                {t("list")}
              </Button>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                aria-pressed={view === "scale"}
                className="aria-pressed:bg-background"
                onClick={() => setView("scale")}
              >
                <CalendarClock aria-hidden />
                {t("scale")}
              </Button>
            </div>
            {Boolean(goals.data?.length) && (
              <select
                aria-label={t("goalFilter")}
                value={selectedGoal?.id ?? ""}
                className={`${plannerSelectClass} max-w-64`}
                onChange={(event) => setGoalId(event.target.value)}
              >
                <option value="">{t("allGoals")}</option>
                {goals.data?.map((goal) => (
                  <option key={goal.id} value={goal.id}>
                    {goal.title}
                  </option>
                ))}
              </select>
            )}
          </div>
          <section aria-label={t("dayPlan")} className="grid min-w-0 gap-4">
            {(["all_day", "date_only"] as const).map((mode) => {
              const group = visibleSlots.filter((slot) => slot.plan.time_mode === mode);
              return (
                group.length > 0 && (
                  <section
                    key={mode}
                    aria-label={t(mode === "all_day" ? "allDay" : "noTime", {
                      count: group.length,
                    })}
                    className="grid gap-2"
                  >
                    <h3 className="text-sm font-semibold">
                      {t(mode === "all_day" ? "allDay" : "noTime", { count: group.length })}
                    </h3>
                    <PlanDayList slots={group} {...slotControls} />
                  </section>
                )
              );
            })}
            {view === "list" ? (
              (visibleSlots.length === 0 || timedSlots.length > 0) && (
                <section aria-label={t("timed")} className="grid gap-2">
                  {timedSlots.length > 0 && (
                    <h3 className="flex items-baseline gap-2 text-sm font-semibold">
                      {t("timed")}{" "}
                      <span className="text-xs font-normal text-muted-foreground">
                        {plannerText(`sorts.${timedSort}`)}
                      </span>
                    </h3>
                  )}
                  <PlanDayList slots={timedSlots} {...slotControls} />
                </section>
              )
            ) : (
              <TodayScale
                slots={visibleSlots}
                date={date}
                now={now}
                zone={zone}
                isToday={date === today}
                canAdd={canAdd}
                actual={
                  trackingEnabled ? { data, now: actual.now, slices: visibleActual } : undefined
                }
                {...slotControls}
              />
            )}
          </section>
          {trackingEnabled && (
            <TrackingTodayRecords
              data={data}
              slices={visibleActual}
              now={actual.now}
              scale={view === "scale"}
            />
          )}
          {unscheduledGoals.length > 0 && (
            <TodayTasks
              heading={t("weeklyGoalTasks")}
              icon="goal"
              tasks={unscheduledGoals}
              {...taskControls}
              onComplete={(task) =>
                canWrite && writableTeamIds.has(task.team_id) && (() => void complete(task))
              }
            />
          )}
          {datedTasks.length > 0 && (
            <TodayTasks
              heading={t("datedTasks")}
              icon="date"
              tasks={datedTasks}
              {...taskControls}
              onEditDate={(task) =>
                canWrite && writableTeamIds.has(task.team_id) && (() => setDueTask(task))
              }
            />
          )}
        </>
      )}
      {editor && (
        <WeekPlanEditor
          key={`${memberId}:${editor.plan?.id ?? editor.taskId ?? editor.date}`}
          data={data}
          target={editor}
          onClose={() => setEditor(undefined)}
        />
      )}
      {review && zone && (
        <TodayOverdue
          workspaceId={workspaceId}
          slots={overdueSlots}
          today={today}
          zone={zone}
          onClose={() => setReview(false)}
        />
      )}
      {dueTask && (
        <TodayDueDate
          task={dueTask}
          busy={dates.isPending}
          error={dates.isError}
          onClose={() => {
            setDueTask(undefined);
            dates.reset();
          }}
          onSave={(dueDate) =>
            dates.mutate(
              {
                type: "update",
                id: dueTask.id,
                revision: dueTask.revision,
                patch: { due_date: dueDate },
              },
              { onSuccess: () => setDueTask(undefined) },
            )
          }
        />
      )}
      {transition && (
        <TaskTransitionDialog
          transition={transition}
          busy={completion.isPending}
          error={notice ? t(notice) : null}
          offline={false}
          close={() => setTransition(undefined)}
          proceed={(mode) => void complete(transition.task, mode)}
        />
      )}
    </section>
  );
}

function TodayTasks({
  heading,
  icon,
  tasks,
  busy,
  canSchedule,
  date,
  schedule,
  onOpen,
  onComplete,
  onEditDate,
}: {
  heading: string;
  icon: "goal" | "date";
  tasks: TimeTask[];
  busy: boolean;
  canSchedule: (teamId: string) => boolean;
  date: string;
  schedule: (task: TimeTask) => void;
  onOpen: (task: TimeTask) => void;
  onComplete?: (task: TimeTask) => false | (() => void);
  onEditDate?: (task: TimeTask) => false | (() => void);
}) {
  const t = useTranslations("time.today");
  const format = useFormatter();
  const Icon = icon === "goal" ? Target : CalendarDays;
  return (
    <section aria-label={heading} className="grid gap-2">
      <h3 className="flex items-center gap-2 text-base font-semibold">
        <Icon className="size-4 text-teal-700 dark:text-teal-300" aria-hidden />
        {heading}
      </h3>
      <ul className="divide-y rounded-lg border bg-card px-3">
        {tasks.map((task) => {
          const finish = onComplete?.(task);
          const editDate = onEditDate?.(task);
          return (
            <li key={task.id} className="flex min-w-0 flex-wrap items-center gap-2 py-2">
              <div className="min-w-0 flex-1 basis-36">
                <p className="break-words text-sm font-medium">{task.title}</p>
                {icon === "date" && task.due_date && (
                  <p className="text-xs text-muted-foreground">
                    {format.dateTime(new Date(`${task.due_date}T00:00:00Z`), {
                      dateStyle: "medium",
                      timeZone: "UTC",
                    })}
                  </p>
                )}
              </div>
              {canSchedule(task.team_id) && (
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => schedule(task)}
                  disabled={busy}
                >
                  {date}
                </Button>
              )}
              {icon === "goal" && canSchedule(task.team_id) && (
                <Button size="sm" variant="ghost" onClick={() => onOpen(task)} disabled={busy}>
                  {t("schedule")}
                </Button>
              )}
              {editDate && (
                <Button size="sm" variant="ghost" onClick={editDate} disabled={busy}>
                  {t("changeDate")}
                </Button>
              )}
              {finish && (
                <Button
                  size="icon"
                  variant="ghost"
                  onClick={finish}
                  aria-label={t("completeTask", { title: task.title })}
                  disabled={busy}
                >
                  <Check aria-hidden />
                </Button>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function TodayDueDate({
  task,
  busy,
  error,
  onClose,
  onSave,
}: {
  task: TimeTask;
  busy: boolean;
  error: boolean;
  onClose: () => void;
  onSave: (value: string | null) => void;
}) {
  const t = useTranslations("time.today");
  const common = useTranslations("common");
  const [date, setDate] = useState(task.due_date ?? "");
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    onSave(date || null);
  }
  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent className="w-[calc(100%-2rem)]">
        <DialogHeader>
          <DialogTitle>{t("changeDate")}</DialogTitle>
          <DialogDescription>{task.title}</DialogDescription>
        </DialogHeader>
        <form className="grid gap-3" onSubmit={submit}>
          <label className="grid gap-1 text-sm font-medium">
            {t("dueDate")}
            <Input type="date" value={date} onChange={(event) => setDate(event.target.value)} />
          </label>
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {t("saveError")}
            </p>
          )}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={onClose} disabled={busy}>
              {common("cancel")}
            </Button>
            <Button disabled={busy || date === (task.due_date ?? "")}>{common("save")}</Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
